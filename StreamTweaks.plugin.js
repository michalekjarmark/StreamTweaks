/**
 * @name StreamTweaks
 * @author michalekjarmark (original code: Riolubruh & YABDP4Nitro contributors)
 * @authorLink https://github.com/michalekjarmark
 * @version 1.1.0
 * @description Enhanced screen sharing: unlocked stream quality, custom resolution/FPS/bitrate, a quick quality switcher in the Go Live modal, forced video codec and stream sharpening.
 * @source https://github.com/michalekjarmark/StreamTweaks
 * @updateUrl https://raw.githubusercontent.com/michalekjarmark/StreamTweaks/main/StreamTweaks.plugin.js
 */
/*@cc_on
@if(@_jscript)
    WScript.Quit();
@else@*/

/*    ***** ATTRIBUTION NOTICE *****
 *
 * YABDP4Nitro is a free BetterDiscord plugin that bypasses and unlocks Nitro-locked features in the Discord client.
 *
 * Copyright (c) 2025 Riolubruh and contributors
 *
 * Licensed under the Open Software License version 3.0 (OSL-3.0).
 * You may use, distribute, and modify this code under the terms of this license.
 *
 * Derivative works must be licensed under OSL-3.0.
 *
 * Removal or modification of this notice in the source code of any Derivative Work
 * of this software violates the terms of the license.
 *
 * This software is provided on an "AS IS" BASIS and WITHOUT WARRANTY, either express or implied,
 * including, without limitation, the warranties of non-infringement, merchantability or fitness for a particular purpose.
 * THE ENTIRE RISK AS TO THE QUALITY OF THIS SOFTWARE IS WITH YOU.
 *
 * You should have received a copy of the license agreement alongside this file.
 * If not, please visit https://opensource.org/license/osl-3-0-php
 *
*/

/*    ***** MODIFICATION NOTICE *****
 *
 * StreamTweaks is a Derivative Work of YABDP4Nitro (https://github.com/riolubruh/YABDP4Nitro).
 * It was created by michalekjarmark on 2026-12-01 from YABDP4Nitro 7.0.11 (commit 83f70a7).
 *
 * Changes made to the Original Work:
 *  - only the screen sharing / streaming features were kept, every other feature was removed;
 *  - the TypeScript sources were rewritten as a single plain JavaScript file (no build step);
 *  - the quality modal uses BdApi.UI.showConfirmationModal instead of Discord's internal modal modules;
 *  - fixed: turning off "High quality screen sharing" no longer blocks Discord's own stream settings;
 *  - added null-safety guards, a module status view and a custom bitrate toggle in the quality modal;
 *  - replaced the self-updater and added a watcher for upstream changes;
 *  - renamed the plugin, settings and UI text; changed the quality presets (added 144/240/360 FPS);
 *  - redesigned the quality modal: resolution and frame rate pickers with free input, grouped bitrate fields.
 *
 * StreamTweaks is distributed under the Open Software License 3.0 (see LICENSE.md).
 * By installing, using or distributing it you agree to the terms of that license.
 * StreamTweaks is not affiliated with or endorsed by the authors of YABDP4Nitro.
 */

/*
 * Where the code comes from (YABDP4Nitro source file -> function here):
 *   src/patches/modules/streamBypass.ts        -> patchVideoQuality, patchStreamSettingsAllowed
 *   src/patches/modules/goLiveModal.tsx        -> patchStreamValidator, patchGoLiveModal, QualityButton
 *   src/patches/modules/videoCodecs.ts         -> patchVideoCodec
 *   src/patches/modules/sharpenStreams.tsx     -> Sharpener, patchSharpenTiles, patchSharpenPip
 *   src/patches/contextMenus/streamContext.tsx -> streamContextMenuPatch
 *
 * Network requests (only when enabled in settings, at most once a day):
 *   - UPDATE_URL     — checks for a newer version of this file,
 *   - api.github.com — checks whether upstream changed the files listed above.
 */

"use strict";

const NAME = "StreamTweaks";
const VERSION = "1.1.0";

// Raw URL of this file in its repository. Empty = self-update disabled.
const UPDATE_URL = "https://raw.githubusercontent.com/michalekjarmark/StreamTweaks/main/StreamTweaks.plugin.js";

// Upstream project and the commit (YABDP4Nitro 7.0.11) the code was last synced with.
const UPSTREAM_REPO = "riolubruh/YABDP4Nitro";
const UPSTREAM_BRANCH = "main";
const UPSTREAM_SYNCED_COMMIT = "83f70a7241f7adac13bd3f7e631e3a30732d784e";
const UPSTREAM_WATCHED_FILES = [
	"src/patches/modules/streamBypass.ts",
	"src/patches/modules/videoCodecs.ts",
	"src/patches/modules/goLiveModal.tsx",
	"src/patches/modules/sharpenStreams.tsx",
	"src/patches/contextMenus/streamContext.tsx",
];

const DAY_MS = 24 * 60 * 60 * 1000;

const api = new BdApi(NAME);
const { React, Webpack, UI, Components, ContextMenu } = api;
const { Filters } = Webpack;
const h = React.createElement;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS = {
	screenSharing: true,
	removeScreenshareUpsell: true,
	ResolutionSwapper: true,
	CustomResolution: 1440,
	CustomFPS: 60,
	CustomBitrateEnabled: false,
	minBitrate: -1,
	targetBitrate: -1,
	maxBitrate: -1,
	voiceBitrate: -1,
	videoCodec: -1,
	sharpenStreams: false,
	userSharpenPreferences: {},
	checkForUpdates: true,
	watchUpstream: true,
	lastUpdateCheck: 0,
	lastUpstreamNotice: "",
};

const Settings = {
	data: null,
	listeners: new Set(),

	all() {
		if (!this.data) this.data = { ...DEFAULT_SETTINGS, ...(api.Data.load("settings") ?? {}) };
		return this.data;
	},
	get(key) {
		return this.all()[key];
	},
	set(key, value) {
		this.data = { ...this.all(), [key]: value };
		api.Data.save("settings", this.data);
		this.listeners.forEach((listener) => listener());
	},
	subscribe(listener) {
		Settings.listeners.add(listener);
		return () => Settings.listeners.delete(listener);
	},
};

function useSetting(selector) {
	return React.useSyncExternalStore(Settings.subscribe, () => selector(Settings.all()));
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Same as getKey from upstream's src/global/webpack: finds the key whose value matches the filter.
function getKey(obj, filter) {
	if (!obj) return undefined;
	for (const key in obj) {
		try {
			if (filter(obj[key])) return { module: obj, key };
		} catch {
			// some declarations throw when read — skip them
		}
	}
	return undefined;
}

function compareVersions(a, b) {
	const pa = String(a).split(".").map(Number);
	const pb = String(b).split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		const diff = (pa[i] || 0) - (pb[i] || 0);
		if (diff) return Math.sign(diff);
	}
	return 0;
}

function isAbortError(err) {
	return err?.name === "AbortError" || /abort/i.test(String(err?.message ?? err));
}

/* ------------------------------------------------------------------ */
/* Patch: quality and bitrate (streamBypass.ts)                        */
/* ------------------------------------------------------------------ */

async function patchVideoQuality(signal) {
	const VoiceConnection = await Webpack.waitForModule(
		Filters.byPrototypeKeys("updateVideoQuality"),
		{ signal }
	);
	if (signal.aborted) return;
	if (!VoiceConnection?.prototype) throw new Error("Class with updateVideoQuality not found");

	api.Patcher.before(VoiceConnection.prototype, "updateVideoQuality", (connection) => {
		const s = Settings.all();
		const custom = s.CustomBitrateEnabled;

		if (s.voiceBitrate >= 0) connection.setVoiceBitRate?.(s.voiceBitrate * 1000);

		const vqm = connection.videoQualityManager;
		if (!vqm) return;

		const quality = {
			bitrateMax: custom && s.maxBitrate > 0 ? s.maxBitrate * 1000 : null,
			bitrateMin: custom && s.minBitrate >= 0 ? s.minBitrate * 1000 : null,
			bitrateTarget: custom && s.targetBitrate >= 0 ? s.targetBitrate * 1000 : null,
		};

		if (vqm.options) {
			vqm.options.videoBitrateFloor = custom && s.minBitrate > 0 ? s.minBitrate * 1000 : 150000;
		}

		vqm.setGoliveQuality?.(quality);

		// camera
		if (connection.context === "default") vqm.setQualityOverwrite?.({ ...quality });
	});
}

// areStreamSettingsAllowed — unlocks resolution/FPS choices in the Go Live modal.
async function patchStreamSettingsAllowed(signal) {
	const mod = await Webpack.waitForModule(
		Filters.bySource("preset)&&", "resolution&&", "fps&&"),
		{ signal }
	);
	if (signal.aborted) return;
	const key = mod && Object.keys(mod).find(Boolean);
	if (!key) throw new Error("areStreamSettingsAllowed not found");

	// Upstream uses `screenSharing ?? original`, which returns false whenever the option is off
	// and blocks even the free settings. Here, turning it off restores Discord's behaviour.
	api.Patcher.instead(mod, key, (thisObj, args, original) =>
		Settings.get("screenSharing") ? true : original.apply(thisObj, args)
	);
}

/* ------------------------------------------------------------------ */
/* Patch: validator and Go Live modal (goLiveModal.tsx)                */
/* ------------------------------------------------------------------ */

const GO_LIVE_SOURCE = "GQgGHISKZ5aYqYeYhX9isDUHGw";

async function patchStreamValidator(signal) {
	const find = () =>
		getKey(
			Webpack.getBySource("canStreamWithSettings", { raw: true })?.declarations,
			Filters.byStrings("canStreamWithSettings")
		);

	let found = find();
	if (!found) {
		await Webpack.waitForModule(Filters.bySource("canStreamWithSettings"), { signal });
		if (signal.aborted) return;
		found = find();
	}
	if (!found) throw new Error("canStreamWithSettings not found");

	api.Patcher.instead(found.module, found.key, (thisObj, args, original) =>
		Settings.get("screenSharing") ? true : original.apply(thisObj, args)
	);
}

// The Go Live modal is lazy-loaded — this patch applies after the modal is opened for the first time.
async function patchGoLiveModal(signal) {
	const goLive = await Webpack.waitForModule(Filters.bySource(GO_LIVE_SOURCE), { signal });
	if (signal.aborted) return;
	if (typeof goLive?.default !== "function") throw new Error("Go Live module has no default export");

	api.Patcher.after(goLive, "default", (_, __, ret) => {
		try {
			modifyGoLiveFooter(ret);
		} catch (err) {
			api.Logger.error("Failed to modify the Go Live footer, modal left unchanged:", err);
		}
		return ret;
	});
}

function modifyGoLiveFooter(ret) {
	const footer = api.Utils.findInTree(ret, (x) => String(x?.className).startsWith("footer"));
	if (!footer) return;
	const footerContent = api.Utils.findInTree(footer, (x) =>
		String(x?.className).startsWith("footerContent")
	);
	if (!footerContent) return;

	const buttons = footerContent.children?.[1]?.props;

	if (Settings.get("removeScreenshareUpsell")) {
		if (Array.isArray(footer.children)) {
			footer.children = footer.children.filter(
				(x) => !String(x?.props?.className ?? "").startsWith("upsell")
			);
		}
		if (Array.isArray(buttons?.children)) {
			buttons.children = buttons.children.filter(
				(x) => !x?.type?.toString?.()?.includes("pill")
			);
		}
	}

	if (Settings.get("ResolutionSwapper") && Array.isArray(buttons?.children)) {
		const exists = buttons.children.some((x) => x?.key === "streamtweaks-quality-button");
		if (!exists) buttons.children.push(h(QualityButton, { key: "streamtweaks-quality-button" }));

		const originalChildren = footerContent.children;
		footerContent.children = h(
			"div",
			{ style: { display: "flex", flexDirection: "column", width: "100%" } },
			h(
				"div",
				{
					style: {
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						width: "100%",
					},
				},
				originalChildren
			)
		);
	}
}

let cachedStreamingHook;
function getStreamingHook() {
	if (cachedStreamingHook) return cachedStreamingHook;
	const raw = Webpack.getModule(Filters.bySource(GO_LIVE_SOURCE), { raw: true });
	cachedStreamingHook = getKey(raw?.declarations, Filters.byStrings(".useContext"));
	return cachedStreamingHook;
}

const ShieldIcon = () =>
	h(
		"svg",
		{ xmlns: "http://www.w3.org/2000/svg", width: "22px", height: "22px", viewBox: "0 0 24 24" },
		h("path", { d: "M0 0h24v24H0z", fill: "none" }),
		h("path", {
			fill: "currentColor",
			d: "M12 12h7c-.53 4.11-3.28 7.78-7 8.92zH5V6.3l7-3.11M12 1L3 5v6c0 5.55 3.84 10.73 9 12c5.16-1.27 9-6.45 9-12V5z",
		})
	);

// Button in the Go Live modal footer that opens the quick quality settings.
function QualityButton() {
	const hook = getStreamingHook();
	if (!hook) return null;
	// Go Live modal context hook: [state, dispatch]
	const [, dispatch] = hook.module[hook.key]();

	const forceQuality = (type, payload) => {
		dispatch({ type, ...payload });

		const store = Webpack.Stores.ApplicationStreamingSettingsStore;
		const state = store?.getState?.();
		if (!state) return;
		store.initialize({
			resolution: type === "set_resolution" ? payload.resolution : state.resolution,
			fps: type === "set_fps" ? payload.fps : state.fps,
			preset: 3,
			soundshareEnabled: state.soundshareEnabled,
		});
	};

	const open = () => openQualityModal(forceQuality);
	const IconModule = Webpack.getByKeys("Icon", "ChannelIcon");

	return h(
		"div",
		{
			style: {
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				borderRadius: "var(--radius-sm)",
				backgroundColor: "var(--control-secondary-background-default)",
				borderColor: "var(--control-secondary-border-default)",
				minHeight: "38px",
				minWidth: "38px",
			},
		},
		IconModule?.Icon
			? h(IconModule.Icon, {
					tooltip: "Stream quality settings",
					tooltipPosition: "top",
					onClick: open,
					icon: ShieldIcon,
				})
			: h(Components.Button, { onClick: open }, "Quality")
	);
}

// Quick picks in the quality modal. Any other value can be typed in. Frame rates above 60 are
// passed to Discord as-is; whether they are honoured depends on Discord's encoder, the GPU and
// the refresh rate of the captured screen.
const RESOLUTION_OPTIONS = [
	{ value: 480, label: "480p" },
	{ value: 720, label: "720p" },
	{ value: 1080, label: "1080p" },
	{ value: 1440, label: "1440p" },
	{ value: 2160, label: "4K" },
];
const FPS_OPTIONS = [15, 30, 60, 120, 144, 240, 360].map((value) => ({ value, label: String(value) }));

// Settings edited in the quality modal. Bitrates use -1 for "Discord's default" (shown as an empty field).
const QUALITY_KEYS = [
	"CustomResolution",
	"CustomFPS",
	"CustomBitrateEnabled",
	"minBitrate",
	"targetBitrate",
	"maxBitrate",
	"voiceBitrate",
];
const BITRATE_FIELDS = [
	{ key: "minBitrate", label: "Min" },
	{ key: "targetBitrate", label: "Target" },
	{ key: "maxBitrate", label: "Max" },
];

const fieldId = (key) => `streamtweaks-quality-${key}`;

// Styles for the quality modal. Colours come from Discord's theme variables (with fallbacks),
// so the modal follows the client theme and custom themes such as ClearVision.
const STYLES = `
.streamtweaks-quality {
	display: flex;
	flex-direction: column;
	gap: 16px;
	padding: 4px 8px 8px 0;
	color: var(--text-default, var(--text-normal, #dbdee1));
	font-size: 14px;
	line-height: 18px;
}
.streamtweaks-section {
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.streamtweaks-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}
.streamtweaks-label {
	font-size: 12px;
	font-weight: 600;
	letter-spacing: 0.02em;
	text-transform: uppercase;
	color: var(--text-muted, #949ba4);
}
.streamtweaks-segmented {
	display: flex;
	gap: 2px;
	padding: 3px;
	border-radius: var(--radius-sm, 8px);
	background: var(--background-mod-subtle, rgba(78, 80, 88, 0.3));
	border: 1px solid var(--border-subtle, transparent);
}
.streamtweaks-segment {
	flex: 1 1 0;
	min-width: 0;
	padding: 6px 2px;
	border: 0;
	border-radius: 6px;
	background: transparent;
	color: var(--interactive-text-default, var(--interactive-normal, #b5bac1));
	font: inherit;
	font-weight: 500;
	white-space: nowrap;
	cursor: pointer;
	transition: background-color 0.15s ease, color 0.15s ease;
}
.streamtweaks-segment:hover {
	background: var(--interactive-background-hover, var(--background-modifier-hover, rgba(78, 80, 88, 0.3)));
	color: var(--interactive-text-hover, var(--interactive-hover, #dbdee1));
}
.streamtweaks-segment[aria-checked="true"] {
	background: var(--brand-500, #5865f2);
	color: var(--white, #fff);
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}
.streamtweaks-segment:focus-visible {
	outline: 2px solid var(--focus-primary, var(--brand-500, #5865f2));
	outline-offset: 1px;
}
.streamtweaks-input {
	display: flex;
	align-items: center;
	gap: 6px;
	box-sizing: border-box;
	height: 38px;
	padding: 0 10px;
	border-radius: var(--radius-sm, 8px);
	background: var(--input-background-default, var(--input-background, rgba(0, 0, 0, 0.25)));
	border: 1px solid var(--input-border-default, var(--border-subtle, transparent));
	cursor: text;
	transition: border-color 0.15s ease, opacity 0.15s ease;
}
.streamtweaks-input:focus-within {
	border-color: var(--brand-500, #5865f2);
}
.streamtweaks-input.is-compact {
	width: 100px;
	height: 32px;
}
.streamtweaks-input.is-disabled {
	opacity: 0.5;
	cursor: not-allowed;
}
.streamtweaks-input input {
	flex: 1 1 auto;
	width: 100%;
	min-width: 0;
	padding: 0;
	border: 0;
	outline: 0;
	background: transparent;
	color: var(--text-default, var(--text-normal, #dbdee1));
	font: inherit;
	font-size: 15px;
	font-variant-numeric: tabular-nums;
}
.streamtweaks-input input:disabled {
	cursor: not-allowed;
}
.streamtweaks-input input::placeholder {
	color: var(--text-muted, #949ba4);
}
.streamtweaks-suffix {
	flex: none;
	color: var(--text-muted, #949ba4);
	font-size: 13px;
	user-select: none;
}
.streamtweaks-card {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 12px 14px;
	border-radius: var(--radius-md, 12px);
	background: var(--background-mod-subtle, rgba(78, 80, 88, 0.16));
	border: 1px solid var(--border-subtle, transparent);
}
.streamtweaks-card-title {
	font-size: 15px;
	font-weight: 600;
	color: var(--text-strong, var(--header-primary, #f2f3f5));
}
.streamtweaks-hint {
	margin-top: 2px;
	font-size: 13px;
	line-height: 16px;
	color: var(--text-muted, #949ba4);
}
.streamtweaks-fields {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 10px;
}
.streamtweaks-field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 0;
}
.streamtweaks-fields.is-disabled .streamtweaks-label {
	opacity: 0.5;
}
.streamtweaks-note {
	display: flex;
	align-items: flex-start;
	gap: 10px;
	padding: 10px 12px;
	border-radius: var(--radius-sm, 8px);
	background: var(--background-feedback-info, rgba(88, 101, 242, 0.12));
	font-size: 13px;
	line-height: 18px;
}
.streamtweaks-note svg {
	flex: none;
	margin-top: 1px;
	color: var(--icon-feedback-info, var(--text-feedback-info, var(--brand-500, #5865f2)));
}
`;

// Segmented button group; exactly one option is highlighted, or none for a typed-in value.
function SegmentedControl({ options, value, onChange, label }) {
	return h(
		"div",
		{ className: "streamtweaks-segmented", role: "radiogroup", "aria-label": label },
		options.map((option) =>
			h(
				"button",
				{
					key: option.value,
					type: "button",
					role: "radio",
					"aria-checked": option.value === value,
					className: "streamtweaks-segment",
					onClick: () => onChange(option.value),
				},
				option.label
			)
		)
	);
}

// Digits-only text field with a unit. With `optional`, an empty field means -1 (Discord's default).
// Input that is incomplete or below `min` is not committed and is reverted when the field loses focus.
function NumberField({ id, value, onChange, min = 0, optional = false, suffix, compact, disabled, label }) {
	const format = (v) => (optional && v < 0 ? "" : String(v));
	const parse = (text) => (text === "" ? (optional ? -1 : NaN) : Number(text));
	const [text, setText] = React.useState(() => format(value));

	// follow changes made outside the field (segment clicks)
	React.useEffect(() => {
		setText((prev) => (parse(prev) === value ? prev : format(value)));
	}, [value]);

	const handleChange = (event) => {
		const next = String(event?.target?.value ?? "").replace(/\D/g, "").slice(0, 6);
		setText(next);
		const number = parse(next);
		if (number === -1 || (Number.isFinite(number) && number >= min)) onChange(number);
	};

	const className = ["streamtweaks-input", compact && "is-compact", disabled && "is-disabled"]
		.filter(Boolean)
		.join(" ");

	return h(
		"label",
		{ className },
		h("input", {
			id,
			type: "text",
			inputMode: "numeric",
			autoComplete: "off",
			spellCheck: false,
			placeholder: optional ? "Auto" : "",
			"aria-label": label,
			value: text,
			disabled,
			onChange: handleChange,
			onBlur: () => setText(format(value)),
		}),
		suffix && h("span", { className: "streamtweaks-suffix" }, suffix)
	);
}

const InfoIcon = () =>
	h(
		"svg",
		{ xmlns: "http://www.w3.org/2000/svg", width: 16, height: 16, viewBox: "0 0 24 24", "aria-hidden": true },
		h("path", {
			fill: "currentColor",
			d: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 15h-2v-6h2v6Zm0-8h-2V7h2v2Z",
		})
	);

function QualityModalContent({ draft }) {
	const [values, setValues] = React.useState(() => ({ ...draft }));

	const update = (patch) => {
		Object.assign(draft, patch);
		setValues((prev) => ({ ...prev, ...patch }));
	};
	const bind = (key) => ({ id: fieldId(key), value: values[key], onChange: (v) => update({ [key]: v }) });
	const bitrateOff = !values.CustomBitrateEnabled;

	const pickerSection = (key, label, suffix, options) =>
		h(
			"section",
			{ className: "streamtweaks-section" },
			h(
				"div",
				{ className: "streamtweaks-row" },
				h("label", { className: "streamtweaks-label", htmlFor: fieldId(key) }, label),
				h(NumberField, { ...bind(key), min: 1, suffix, compact: true, label })
			),
			h(SegmentedControl, { label, options, value: values[key], onChange: (v) => update({ [key]: v }) })
		);

	return h(
		"div",
		{ className: "streamtweaks-quality" },
		pickerSection("CustomResolution", "Resolution", "p", RESOLUTION_OPTIONS),
		pickerSection("CustomFPS", "Frame rate", "FPS", FPS_OPTIONS),
		h(
			"section",
			{ className: "streamtweaks-card" },
			h(
				"div",
				{ className: "streamtweaks-row" },
				h(
					"div",
					null,
					h("div", { className: "streamtweaks-card-title" }, "Custom bitrate"),
					h("div", { className: "streamtweaks-hint" }, "Streams and camera. Empty = Discord's default.")
				),
				h(Components.SwitchInput, {
					id: fieldId("CustomBitrateEnabled"),
					ariaLabel: "Custom bitrate",
					value: values.CustomBitrateEnabled,
					onChange: (v) => update({ CustomBitrateEnabled: Boolean(v) }),
				})
			),
			h(
				"div",
				{ className: bitrateOff ? "streamtweaks-fields is-disabled" : "streamtweaks-fields" },
				BITRATE_FIELDS.map((field) =>
					h(
						"div",
						{ key: field.key, className: "streamtweaks-field" },
						h("label", { className: "streamtweaks-label", htmlFor: fieldId(field.key) }, field.label),
						h(NumberField, {
							...bind(field.key),
							optional: true,
							suffix: "kbps",
							disabled: bitrateOff,
							label: `${field.label} bitrate`,
						})
					)
				)
			)
		),
		h(
			"section",
			{ className: "streamtweaks-card" },
			h(
				"div",
				{ className: "streamtweaks-row" },
				h(
					"div",
					null,
					h("label", { className: "streamtweaks-card-title", htmlFor: fieldId("voiceBitrate") }, "Voice bitrate"),
					h("div", { className: "streamtweaks-hint" }, "Can't exceed the channel's limit.")
				),
				h(NumberField, { ...bind("voiceBitrate"), optional: true, suffix: "kbps", compact: true, label: "Voice bitrate" })
			)
		),
		h(
			"div",
			{ className: "streamtweaks-note" },
			h(InfoIcon),
			h(
				"span",
				null,
				"Bitrate changes apply to an active stream right away. FPS above 60 needs a screen that refreshes that fast and a GPU that can encode it."
			)
		)
	);
}

function openQualityModal(forceQuality) {
	const current = Settings.all();
	const draft = {};
	for (const key of QUALITY_KEYS) draft[key] = current[key];

	UI.showConfirmationModal("Stream quality", h(QualityModalContent, { draft }), {
		confirmText: "Apply",
		cancelText: "Cancel",
		onConfirm: () => applyQuality(draft, forceQuality),
	});
}

function applyQuality(draft, forceQuality) {
	try {
		forceQuality("set_resolution", { resolution: draft.CustomResolution });
		forceQuality("set_fps", { fps: draft.CustomFPS });
		forceQuality("set_min_bitrate", { minBitrate: draft.minBitrate });
		forceQuality("set_target_bitrate", { targetBitrate: draft.targetBitrate });
		forceQuality("set_max_bitrate", { maxBitrate: draft.maxBitrate });
	} catch (err) {
		api.Logger.error("Failed to set quality in the Go Live modal:", err);
	}

	for (const [key, value] of Object.entries(draft)) Settings.set(key, value);
	refreshActiveConnections();
}

// Makes the active stream and the voice/camera connection recalculate their quality.
function refreshActiveConnections() {
	try {
		const { MediaEngineStore, UserStore } = Webpack.Stores;
		const me = UserStore.getCurrentUser()?.id;
		const connections = Array.from(MediaEngineStore.getMediaEngine()?.connections?.values?.() ?? []);

		connections
			.find((c) => c?.streamUserId == me && c?.context === "stream")
			?.updateVideoQuality?.();
		connections
			.find((c) => c?.userId == me && c?.context === "default" && !c?.streamUserId)
			?.updateVideoQuality?.();
	} catch (err) {
		api.Logger.error("Failed to refresh the quality of active connections:", err);
	}
}

/* ------------------------------------------------------------------ */
/* Patch: forced video codec (videoCodecs.ts)                          */
/* ------------------------------------------------------------------ */

async function patchVideoCodec(signal) {
	const filter = Filters.bySource("getCodecOptions");
	const find = () =>
		Webpack.getMangled(
			filter,
			{ Connection: (x) => x?.prototype?.getCodecOptions },
			{ mapDeclarations: true }
		)?.Connection?.prototype;

	let proto = find();
	if (!proto) {
		await Webpack.waitForModule(filter, { signal });
		if (signal.aborted) return;
		proto = find();
	}
	if (!proto) throw new Error("getCodecOptions not found");

	api.Patcher.after(proto, "getCodecOptions", (_, __, ret) => {
		const codec = Settings.get("videoCodec");
		// indexes: 0 AV1, 1 H265, 2 H264, 3 VP8
		if (codec >= 0 && ret?.videoDecoders?.[codec]) ret.videoEncoder = ret.videoDecoders[codec];
	});
}

/* ------------------------------------------------------------------ */
/* Patch: stream sharpening (sharpenStreams.tsx)                       */
/* ------------------------------------------------------------------ */

const sharpenFilterId = (userId) => `streamtweaks-sharpen-${userId}`;

function Sharpener({ userId }) {
	const ref = React.useRef(null);
	const percent = useSetting((s) => s.userSharpenPreferences?.[userId] ?? 0);
	const sharpness = percent / 100;
	const [height, setHeight] = React.useState(1980);

	React.useEffect(() => {
		if (!ref.current) return undefined;
		const observer = new ResizeObserver((entries) => {
			const rect = entries?.[0]?.contentRect;
			if (rect) setHeight(rect.height);
		});
		observer.observe(ref.current);
		return () => observer.disconnect();
	}, []);

	// smaller video = weaker effect
	const sizeFactor = Math.min((height / screen.height) * 1.5, 1);

	return h(
		"svg",
		{ ref, style: { width: "100%", height: "100%" } },
		h(
			"filter",
			{ id: sharpenFilterId(userId), colorInterpolationFilters: "sRGB" },
			h("feConvolveMatrix", { order: "3", kernelMatrix: "0 -1 0 -1 5 -1 0 -1 0", result: "sharpen" }),
			h("feComposite", {
				in: "SourceGraphic",
				in2: "sharpen",
				operator: "arithmetic",
				result: "userPreference",
				k1: "0",
				k2: 1 - sharpness,
				k3: sharpness,
				k4: "0",
			}),
			h("feComposite", {
				in: "SourceGraphic",
				in2: "userPreference",
				operator: "arithmetic",
				k1: "0",
				k2: 1 - sizeFactor,
				k3: sizeFactor,
				k4: "0",
			})
		)
	);
}

// video tiles in a call
async function patchSharpenTiles(signal) {
	const mod = await Webpack.waitForModule(Filters.bySource("VideoStream", "videoComponent"), { signal });
	if (signal.aborted) return;
	const memo = Object.values(mod ?? {}).find((x) => x?.type);
	if (!memo) throw new Error("Video tile component not found");

	api.Patcher.after(memo, "type", (_, [props], ret) => {
		if (!Settings.get("sharpenStreams") || !props?.userId) return;
		const children = ret?.props?.children;
		if (!Array.isArray(children)) return;

		children.push(h(Sharpener, { key: "streamtweaks-sharpener", userId: props.userId }));
		if (children[0]?.props) {
			children[0].props.style = {
				...children[0].props.style,
				filter: `url(#${sharpenFilterId(props.userId)})`,
			};
		}
	});
}

// picture-in-picture window
async function patchSharpenPip(signal) {
	const mod = await Webpack.waitForModule(Filters.bySource("backgroundKey", "onForceIdle"), { signal });
	if (signal.aborted) return;
	const found = getKey(mod, (x) => x?.toString?.()?.includes?.("backgroundKey"));
	if (!found) throw new Error("Picture-in-picture component not found");

	api.Patcher.after(found.module, found.key, (_, [props], ret) => {
		if (!Settings.get("sharpenStreams") || !ret?.props) return;
		const userId = props?.backgroundKey?.split?.(":")?.[3];
		if (!userId) return;

		if (Array.isArray(ret.props.children)) {
			ret.props.children.push(h(Sharpener, { key: "streamtweaks-sharpener", userId }));
		}
		ret.props.style = { ...ret.props.style, filter: `url(#${sharpenFilterId(userId)})` };
	});
}

/* ------------------------------------------------------------------ */
/* Stream context menu: sharpness slider (streamContext.tsx)           */
/* ------------------------------------------------------------------ */

let cachedSlider;
function getSlider() {
	cachedSlider ??= Webpack.getByStrings("initialValue", "label", "sortedMarkers", { searchExports: true });
	return cachedSlider;
}

function streamContextMenuPatch(res, props) {
	if (!Settings.get("sharpenStreams")) return;

	const ownerId = props?.stream?.ownerId;
	const me = Webpack.Stores.UserStore?.getCurrentUser()?.id;
	if (!ownerId || ownerId === me) return;

	const Slider = getSlider();
	const items = res?.props?.children?.props?.children;
	if (!Slider || !Array.isArray(items)) return;

	const setSharpness = (value) =>
		Settings.set("userSharpenPreferences", {
			...Settings.get("userSharpenPreferences"),
			[ownerId]: value,
		});

	items.splice(
		2,
		0,
		h(ContextMenu.Item, {
			id: "streamtweaks-sharpness-slider",
			label: h(Slider, {
				initialValue: Settings.get("userSharpenPreferences")?.[ownerId] ?? 0,
				label: h(
					"div",
					{ style: { display: "flex", flexDirection: "column", minWidth: "180px" } },
					h("span", { style: { fontSize: "12px", opacity: 0.6 } }, NAME),
					h("span", { style: { fontSize: "14px", fontWeight: "var(--font-weight-medium)" } }, "Sharpness")
				),
				mini: true,
				handleSize: 16,
				keyboardStep: 1,
				onValueChange: setSharpness,
				asValueChanges: setSharpness,
			}),
		})
	);
}

/* ------------------------------------------------------------------ */
/* Patch list and status                                               */
/* ------------------------------------------------------------------ */

const PATCHES = [
	{ id: "videoQuality", label: "Stream / camera / voice bitrate", run: patchVideoQuality },
	{ id: "settingsAllowed", label: "Resolution and FPS unlock", run: patchStreamSettingsAllowed },
	{ id: "validator", label: "Stream settings validator", run: patchStreamValidator },
	{ id: "goLiveModal", label: "Go Live modal (after it is opened once)", run: patchGoLiveModal },
	{ id: "videoCodec", label: "Forced video codec", run: patchVideoCodec },
	{ id: "sharpenTiles", label: "Sharpening: call tiles", run: patchSharpenTiles },
	{ id: "sharpenPip", label: "Sharpening: picture-in-picture", run: patchSharpenPip },
];

const patchStatus = {};

function PatchStatusList() {
	return h(
		"div",
		{ style: { display: "flex", flexDirection: "column", gap: "4px", color: "var(--text-normal)" } },
		PATCHES.map((patch) => {
			const status = patchStatus[patch.id] ?? { state: "pending" };
			const icon = status.state === "ok" ? "✅" : status.state === "error" ? "❌" : "⏳";
			return h(
				"div",
				{ key: patch.id, title: status.error ?? "" },
				`${icon} ${patch.label}${status.error ? ` — ${status.error}` : ""}`
			);
		})
	);
}

/* ------------------------------------------------------------------ */
/* Updates                                                             */
/* ------------------------------------------------------------------ */

async function fetchText(url, headers) {
	const res = await api.Net.fetch(url, { timeout: 15000, headers });
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
	return res.text();
}

async function checkSelfUpdate(manual) {
	if (!UPDATE_URL) {
		if (manual) UI.showToast("Self-update is disabled — UPDATE_URL is not set.", { type: "warning" });
		return;
	}

	const source = await fetchText(UPDATE_URL);
	const remoteName = source.match(/@name\s+(\S+)/)?.[1];
	const remoteVersion = source.match(/@version\s+(\d+\.\d+\.\d+)/)?.[1];
	if (remoteName !== NAME || !remoteVersion) throw new Error(`Downloaded file is not ${NAME}`);

	if (compareVersions(remoteVersion, VERSION) <= 0) {
		if (manual) UI.showToast(`${NAME} is up to date (${VERSION}).`, { type: "success" });
		return;
	}

	UI.showConfirmationModal(
		`${NAME}: update available`,
		`Version **${remoteVersion}** is available (installed: ${VERSION}). Install it now?`,
		{
			confirmText: "Update",
			cancelText: "Not now",
			onConfirm: () => installUpdate(source, remoteVersion),
		}
	);
}

function installUpdate(source, version) {
	try {
		const fs = require("fs");
		const path = require("path");
		const filename = BdApi.Plugins.get(NAME)?.filename ?? `${NAME}.plugin.js`;
		fs.writeFileSync(path.join(BdApi.Plugins.folder, filename), source);
		UI.showToast(`${NAME} updated to ${version}.`, { type: "success" });
	} catch (err) {
		api.Logger.error("Failed to install the update:", err);
		UI.showToast("Failed to install the update — please update manually.", { type: "error" });
	}
}

// Checks whether upstream YABDP4Nitro changed the files this plugin's code comes from.
async function checkUpstream(manual) {
	const compareUrl = `https://api.github.com/repos/${UPSTREAM_REPO}/compare/${UPSTREAM_SYNCED_COMMIT}...${UPSTREAM_BRANCH}`;
	const data = JSON.parse(
		await fetchText(compareUrl, {
			Accept: "application/vnd.github+json",
			"User-Agent": `${NAME}-BetterDiscord`,
		})
	);

	const changed = (data.files ?? [])
		.map((f) => f.filename)
		.filter((f) => UPSTREAM_WATCHED_FILES.includes(f));
	const headSha = data.commits?.at(-1)?.sha ?? "";

	if (!changed.length) {
		if (manual) UI.showToast("Upstream has not changed the streaming code.", { type: "success" });
		return;
	}
	if (!manual && Settings.get("lastUpstreamNotice") === headSha) return;
	Settings.set("lastUpstreamNotice", headSha);

	UI.showConfirmationModal(
		"Upstream streaming code changed",
		[
			"Since the version this plugin was synced with, YABDP4Nitro changed:",
			changed.map((f) => `- \`${f}\``).join("\n"),
			`These are usually fixes for Discord updates. Consider porting them to ${NAME} (see the README).`,
		],
		{
			confirmText: "Show changes",
			cancelText: "Close",
			onConfirm: () =>
				window.open(
					data.html_url ??
						`https://github.com/${UPSTREAM_REPO}/compare/${UPSTREAM_SYNCED_COMMIT}...${UPSTREAM_BRANCH}`
				),
		}
	);
}

async function runUpdateChecks(manual = false) {
	if (!manual) {
		if (Date.now() - (Settings.get("lastUpdateCheck") || 0) < DAY_MS) return;
		Settings.set("lastUpdateCheck", Date.now());
	}

	if (manual || Settings.get("checkForUpdates")) {
		await checkSelfUpdate(manual).catch((err) => {
			api.Logger.warn("Update check failed:", err);
			if (manual) UI.showToast("Update check failed.", { type: "error" });
		});
	}
	if (manual || Settings.get("watchUpstream")) {
		await checkUpstream(manual).catch((err) => {
			api.Logger.warn("Upstream check failed:", err);
			if (manual) UI.showToast("Upstream check failed.", { type: "error" });
		});
	}
}

/* ------------------------------------------------------------------ */
/* Plugin                                                              */
/* ------------------------------------------------------------------ */

module.exports = class StreamTweaks {
	start() {
		this.controller = new AbortController();
		const { signal } = this.controller;

		api.DOM.addStyle(STYLES);

		for (const patch of PATCHES) {
			patchStatus[patch.id] = { state: "pending" };
			Promise.resolve()
				.then(() => patch.run(signal))
				.then(() => {
					if (!signal.aborted) patchStatus[patch.id] = { state: "ok" };
				})
				.catch((err) => {
					if (signal.aborted || isAbortError(err)) return;
					patchStatus[patch.id] = { state: "error", error: String(err?.message ?? err) };
					api.Logger.error(`Patch "${patch.id}" was not applied:`, err);
				});
		}

		this.unpatchContextMenu = ContextMenu.patch("stream-context", streamContextMenuPatch);

		this.updateTimer = setTimeout(() => runUpdateChecks(false), 15000);
	}

	stop() {
		this.controller?.abort();
		clearTimeout(this.updateTimer);
		this.unpatchContextMenu?.();
		api.Patcher.unpatchAll();
		api.DOM.removeStyle();
	}

	getSettingsPanel() {
		const s = Settings.all();
		const setting = (type, id, name, note, extra = {}) => ({ type, id, name, note, value: s[id], ...extra });

		return UI.buildSettingsPanel({
			onChange: (_category, id, value) => Settings.set(id, value),
			settings: [
				{
					type: "category",
					id: "quality",
					name: "Stream quality",
					collapsible: true,
					shown: true,
					settings: [
						setting("switch", "screenSharing", "High quality screen sharing",
							"Unlocks 1080p/Source at 60 FPS. Turning it off restores Discord's default behaviour."),
						setting("switch", "ResolutionSwapper", "Quick quality switcher in the Go Live modal",
							"Adds a button to the Go Live modal for changing resolution, FPS and bitrate."),
						setting("number", "CustomResolution", "Resolution",
							"Video height in pixels, e.g. 1080, 1440 or 2160. Used as the default in the Go Live quality modal — it takes effect after you click Apply there.",
							{ min: 1 }),
						setting("number", "CustomFPS", "FPS",
							"Frames per second, e.g. 60, 120 or 144. Values above 60 only help if the captured screen refreshes that fast and your GPU can encode it. Used as the default in the Go Live quality modal.",
							{ min: 1 }),
						setting("switch", "removeScreenshareUpsell", "Hide the Nitro upsell in the Go Live modal", ""),
					],
				},
				{
					type: "category",
					id: "bitrate",
					name: "Bitrate",
					collapsible: true,
					shown: false,
					settings: [
						setting("switch", "CustomBitrateEnabled", "Custom bitrate", "Enables the values below for streams and camera."),
						setting("number", "minBitrate", "Minimum bitrate (kbps)", "A negative value uses Discord's default."),
						setting("number", "targetBitrate", "Target bitrate (kbps)", "A negative value uses Discord's default."),
						setting("number", "maxBitrate", "Maximum bitrate (kbps)",
							"0 or less uses the default (3500 kbps without Nitro, 9000 kbps for Nitro quality)."),
						setting("number", "voiceBitrate", "Voice bitrate (kbps)",
							"Cannot exceed the channel's limit, but lets you go lower. -1 = disabled."),
					],
				},
				{
					type: "category",
					id: "advanced",
					name: "Advanced",
					collapsible: true,
					shown: false,
					settings: [
						setting("dropdown", "videoCodec", "Force video codec",
							"Mobile and web clients can only view H.264 and VP8 — with any other codec the stream will load forever for them.",
							{
								options: [
									{ label: "Default (automatic, recommended)", value: -1 },
									{ label: "AV1", value: 0 },
									{ label: "H.265", value: 1 },
									{ label: "H.264", value: 2 },
									{ label: "VP8", value: 3 },
								],
							}),
						setting("switch", "sharpenStreams", "Stream sharpening",
							"Adds a Sharpness slider to the stream context menu, saved per user. Requires hardware acceleration to be enabled in Discord."),
					],
				},
				{
					type: "category",
					id: "updates",
					name: "Updates & diagnostics",
					collapsible: true,
					shown: false,
					settings: [
						setting("switch", "checkForUpdates", "Check for plugin updates",
							UPDATE_URL ? "Checks once a day and asks before installing." : "Inactive — UPDATE_URL is not set."),
						setting("switch", "watchUpstream", "Watch YABDP4Nitro for changes",
							"Checks GitHub once a day for upstream changes to the streaming code and lets you know."),
						{
							type: "button",
							id: "checkNow",
							name: "Check now",
							note: "Checks for plugin updates and upstream changes right away.",
							children: "Check",
							onClick: () => runUpdateChecks(true),
						},
						{
							type: "custom",
							id: "patchStatus",
							name: "Module status",
							note: "❌ usually means Discord changed its code — check whether upstream has a fix.",
							children: h(PatchStatusList),
						},
					],
				},
			],
		});
	}
};

/*@end@*/
