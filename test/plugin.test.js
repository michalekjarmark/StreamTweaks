// Smoke test for StreamTweaks outside Discord.
// Loads the plugin the same way BetterDiscord does (new Function wrapper) against a mocked BdApi
// and fake Discord modules, then checks that every patch behaves like the original code.
//
// Usage: node test/plugin.test.js [path/to/StreamTweaks.plugin.js]
// This cannot prove the webpack filters still match the real Discord client — check
// "Updates & diagnostics -> Module status" in the plugin settings for that.

const fs = require("fs");
const path = require("path");
const assert = require("assert");

const pluginPath = process.argv[2] ?? path.join(__dirname, "..", "StreamTweaks.plugin.js");
const content = fs.readFileSync(pluginPath, "utf8");

/* ---------- minimal Patcher ---------- */
const patches = [];
const Patcher = {
	before(obj, key, cb) {
		const orig = obj[key];
		obj[key] = function (...args) {
			cb(this, args);
			return orig.apply(this, args);
		};
		patches.push(() => (obj[key] = orig));
	},
	after(obj, key, cb) {
		const orig = obj[key];
		obj[key] = function (...args) {
			const ret = orig.apply(this, args);
			const replaced = cb(this, args, ret);
			return replaced === undefined ? ret : replaced;
		};
		patches.push(() => (obj[key] = orig));
	},
	instead(obj, key, cb) {
		const orig = obj[key];
		obj[key] = function (...args) {
			return cb(this, args, orig);
		};
		patches.push(() => (obj[key] = orig));
	},
	unpatchAll() {
		while (patches.length) patches.pop()();
	},
};

/* ---------- fake Discord modules ---------- */
class VoiceConnection {
	constructor(context) {
		this.context = context;
		this.voice = null;
		this.videoQualityManager = {
			options: { videoBitrateFloor: 0 },
			setGoliveQuality: (q) => (this.golive = q),
			setQualityOverwrite: (q) => (this.overwrite = q),
		};
	}
	setVoiceBitRate(bitrate) {
		this.voice = bitrate;
	}
	updateVideoQuality() {
		return "original";
	}
}

const settingsAllowedModule = { areStreamSettingsAllowed: () => "original-allowed" };
const validatorDeclarations = {
	Xy: function canStreamWithSettings() {
		return "original-validator";
	},
};

class CodecConnection {
	getCodecOptions() {
		return { videoEncoder: "H264", videoDecoders: ["AV1", "H265", "H264", "VP8"] };
	}
}

const tileMemo = { type: () => ({ props: { children: [{ props: { style: { opacity: 1 } } }] } }) };
const pipModule = {
	Zz: () => ({ props: { children: [], style: {} } }),
};
pipModule.Zz.toString = () => "function(){backgroundKey}";

const goLiveModule = {
	default: () => ({
		props: {
			children: [
				{
					className: "footer_abc",
					children: [
						{ props: { className: "upsell_xyz" } },
						{
							className: "footerContent_def",
							children: [
								{ props: {} },
								{
									props: {
										children: [
											{ type: { toString: () => "pill" } },
											{ type: { toString: () => "button" } },
										],
									},
								},
							],
						},
					],
				},
			],
		},
	}),
};

const taggedFilter = (tag) => {
	const filter = () => false;
	filter.tag = tag;
	return filter;
};
const Filters = {
	byPrototypeKeys: (...keys) => taggedFilter("proto:" + keys.join()),
	bySource: (...sources) => taggedFilter("src:" + sources.join()),
	byStrings: (...strings) => {
		const filter = (x) => typeof x === "function" && strings.every((s) => x.toString().includes(s));
		filter.tag = "str:" + strings.join();
		return filter;
	},
};

const modulesByFilter = {
	"proto:updateVideoQuality": VoiceConnection,
	"src:preset)&&,resolution&&,fps&&": settingsAllowedModule,
	"src:canStreamWithSettings": {},
	"src:GQgGHISKZ5aYqYeYhX9isDUHGw": goLiveModule,
	"src:getCodecOptions": {},
	"src:VideoStream,videoComponent": { a: null, b: tileMemo },
	"src:backgroundKey,onForceIdle": pipModule,
};

// Go Live modal context hook: the plugin finds it by the ".useContext" string in its source.
const dispatched = [];
function useGoLiveContext() {
	// .useContext
	return [{}, (action) => dispatched.push(action)];
}

const streamingSettings = { state: { resolution: 720, fps: 30, soundshareEnabled: true }, initialized: [] };
const ApplicationStreamingSettingsStore = {
	getState: () => streamingSettings.state,
	initialize(next) {
		streamingSettings.state = next;
		streamingSettings.initialized.push(next);
	},
};

const liveStream = new VoiceConnection("stream");
liveStream.streamUserId = "me";
const MediaEngineStore = { getMediaEngine: () => ({ connections: new Map([["live", liveStream]]) }) };

/* ---------- tiny renderer: function components with useState / useEffect ---------- */
let currentHooks = null;
const ReactMock = {
	createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
	useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
	useState(initial) {
		const hooks = currentHooks;
		const i = hooks.index++;
		if (!(i in hooks.slots)) hooks.slots[i] = typeof initial === "function" ? initial() : initial;
		const setState = (next) => {
			hooks.slots[i] = typeof next === "function" ? next(hooks.slots[i]) : next;
			hooks.root.dirty = true;
		};
		return [hooks.slots[i], setState];
	},
	useEffect(effect, deps) {
		const hooks = currentHooks;
		const i = hooks.index++;
		const prev = hooks.slots[i];
		if (!prev || !deps || deps.some((dep, j) => !Object.is(dep, prev[j]))) {
			hooks.slots[i] = deps;
			hooks.root.effects.push(effect);
		}
	},
};

function createRoot(element) {
	const root = { instances: new Map(), effects: [], dirty: false };
	const renderNode = (node, path) => {
		if (node == null || typeof node === "boolean") return null;
		if (typeof node !== "object") return node;
		if (Array.isArray(node)) return node.map((child, i) => renderNode(child, `${path}[${child?.props?.key ?? i}]`));
		if (typeof node.type === "function") {
			const id = `${path}<${node.type.name}>`;
			if (!root.instances.has(id)) root.instances.set(id, { slots: [], root });
			const hooks = root.instances.get(id);
			hooks.index = 0;
			const previous = currentHooks;
			currentHooks = hooks;
			try {
				return renderNode(node.type(node.props), id);
			} finally {
				currentHooks = previous;
			}
		}
		return { type: node.type, props: { ...node.props, children: renderNode(node.props.children, `${path}/${node.type}`) } };
	};
	root.render = () => {
		for (let pass = 0; pass < 10; pass++) {
			root.dirty = false;
			const tree = renderNode(element, "");
			root.effects.splice(0).forEach((effect) => effect());
			if (!root.dirty) return tree;
		}
		throw new Error("Render loop");
	};
	root.act = (fn) => {
		fn();
		return root.render();
	};
	return root;
}

const findAll = (node, predicate, out = []) => {
	if (Array.isArray(node)) node.forEach((child) => findAll(child, predicate, out));
	else if (node && typeof node === "object") {
		if (predicate(node)) out.push(node);
		findAll(node.props?.children, predicate, out);
	}
	return out;
};
const textOf = (node) =>
	Array.isArray(node)
		? node.map(textOf).join("")
		: node && typeof node === "object"
			? textOf(node.props?.children)
			: node == null || typeof node === "boolean"
				? ""
				: String(node);

/* ---------- mocked BdApi ---------- */
const savedData = {};
const toasts = [];
const modals = [];
const styles = { css: null };

function BdApi() {
	return {
		React: ReactMock,
		Webpack: {
			Filters,
			Stores: {
				UserStore: { getCurrentUser: () => ({ id: "me" }) },
				ApplicationStreamingSettingsStore,
				MediaEngineStore,
			},
			waitForModule: async (filter) => modulesByFilter[filter.tag],
			getBySource: (source) =>
				source === "canStreamWithSettings" ? { declarations: validatorDeclarations } : null,
			getModule: (filter, options) =>
				filter.tag === "src:GQgGHISKZ5aYqYeYhX9isDUHGw" && options?.raw
					? { declarations: { a: null, b: useGoLiveContext } }
					: null,
			getMangled: (filter) =>
				filter.tag === "src:getCodecOptions" ? { Connection: CodecConnection } : undefined,
			getByKeys: () => null,
			getByStrings: () => null,
		},
		UI: {
			showToast: (message) => toasts.push(message),
			showConfirmationModal: (...args) => modals.push(args),
			buildSettingsPanel: (config) => config,
		},
		DOM: {
			addStyle: (css) => (styles.css = css),
			removeStyle: () => (styles.css = null),
		},
		Components: { Button: "Button", SwitchInput: "SwitchInput", NumberInput: "NumberInput" },
		ContextMenu: { patch: () => () => {}, Item: "Item" },
		Data: { load: (key) => savedData[key], save: (key, value) => (savedData[key] = value) },
		Patcher,
		Logger: { error: (...a) => console.log("[logger.error]", ...a), warn: (...a) => console.log("[logger.warn]", ...a) },
		Utils: {
			// method that relies on `this`, like BetterDiscord's
			findInTree(tree, filter) {
				if (filter(tree)) return tree;
				if (typeof tree !== "object" || tree == null) return undefined;
				for (const value of Array.isArray(tree) ? tree : Object.values(tree)) {
					const found = this.findInTree(value, filter);
					if (found !== undefined) return found;
				}
				return undefined;
			},
		},
		Net: { fetch: async () => ({ ok: false, status: 0 }) }, // network always fails
	};
}
global.BdApi = BdApi;
global.window = { open: () => {} };
global.screen = { height: 1080 };

/* ---------- load the plugin like BetterDiscord ---------- */
const pluginModule = { exports: {} };
new Function("require", "module", "exports", "__filename", "__dirname", content)(
	require,
	pluginModule,
	pluginModule.exports,
	pluginPath,
	path.dirname(pluginPath)
);
const plugin = new pluginModule.exports();

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

(async () => {
	plugin.start();
	await tick();
	clearTimeout(plugin.updateTimer);
	const panel = plugin.getSettingsPanel();
	const set = (id, value) => panel.onChange("test", id, value);

	// 1. bitrate — custom bitrate disabled by default
	const stream = new VoiceConnection("stream");
	stream.updateVideoQuality();
	assert.deepStrictEqual(stream.golive, { bitrateMax: null, bitrateMin: null, bitrateTarget: null });
	assert.strictEqual(stream.videoQualityManager.options.videoBitrateFloor, 150000);
	assert.strictEqual(stream.voice, null);

	// custom bitrate + voice bitrate
	set("CustomBitrateEnabled", true);
	set("minBitrate", 2000);
	set("targetBitrate", 6000);
	set("maxBitrate", 10000);
	set("voiceBitrate", 64);
	const camera = new VoiceConnection("default");
	camera.updateVideoQuality();
	assert.deepStrictEqual(camera.golive, { bitrateMax: 10000000, bitrateMin: 2000000, bitrateTarget: 6000000 });
	assert.deepStrictEqual(camera.overwrite, camera.golive);
	assert.strictEqual(camera.videoQualityManager.options.videoBitrateFloor, 2000000);
	assert.strictEqual(camera.voice, 64000);
	assert.strictEqual(savedData.settings.maxBitrate, 10000, "settings are persisted with Data.save");

	// 2. areStreamSettingsAllowed and canStreamWithSettings
	assert.strictEqual(settingsAllowedModule.areStreamSettingsAllowed(), true);
	assert.strictEqual(validatorDeclarations.Xy(), true);
	set("screenSharing", false);
	assert.strictEqual(settingsAllowedModule.areStreamSettingsAllowed(), "original-allowed");
	assert.strictEqual(validatorDeclarations.Xy(), "original-validator");
	set("screenSharing", true);

	// 3. forced codec
	assert.strictEqual(new CodecConnection().getCodecOptions().videoEncoder, "H264");
	set("videoCodec", 0);
	assert.strictEqual(new CodecConnection().getCodecOptions().videoEncoder, "AV1");
	set("videoCodec", -1);

	// 4. Go Live modal: upsell removed, quality button added
	const footer = goLiveModule.default().props.children[0];
	assert.ok(!footer.children.some((c) => c?.props?.className?.startsWith?.("upsell")), "upsell removed");
	const footerContent = footer.children.find((c) => c.className?.startsWith("footerContent"));
	const row = footerContent.children.props.children[0];
	const buttons = row.props.children[0][1].props.children;
	assert.ok(!buttons.some((b) => b?.type?.toString?.() === "pill"), "pill removed");
	assert.ok(buttons.some((b) => b?.props?.key === "streamtweaks-quality-button"), "quality button added");

	// 4b. quality modal: open it from the button, edit the values, apply
	assert.ok(styles.css?.includes(".streamtweaks-segment"), "modal styles are injected on start");
	const qualityButton = buttons.find((b) => b?.props?.key === "streamtweaks-quality-button");
	findAll(createRoot(qualityButton).render(), (n) => n.type === "Button")[0].props.onClick();
	assert.strictEqual(modals.length, 1, "quality modal opened");
	const [modalTitle, modalContent, modalOptions] = modals[0];
	assert.strictEqual(modalTitle, "Stream quality");

	const modal = createRoot(modalContent);
	let tree = modal.render();
	const segment = (label) => findAll(tree, (n) => n.props?.role === "radio" && textOf(n) === label)[0];
	const checked = (label) => segment(label).props["aria-checked"];
	const input = (key) => findAll(tree, (n) => n.type === "input" && n.props.id === `streamtweaks-quality-${key}`)[0];
	const type = (key, text) => (tree = modal.act(() => input(key).props.onChange({ target: { value: text } })));

	// values from step 1: 1440p 60, custom bitrate on, 2000 / 6000 / 10000, voice 64
	assert.strictEqual(checked("1440p"), true, "current resolution is highlighted");
	assert.strictEqual(checked("60"), true, "current FPS is highlighted");
	assert.strictEqual(input("minBitrate").props.value, "2000");
	assert.strictEqual(input("minBitrate").props.disabled, false);

	tree = modal.act(() => segment("144").props.onClick());
	assert.strictEqual(checked("144"), true);
	assert.strictEqual(checked("60"), false);
	assert.strictEqual(input("CustomFPS").props.value, "144", "segment click updates the field");

	tree = modal.act(() => segment("480p").props.onClick());
	assert.strictEqual(input("CustomResolution").props.value, "480");
	type("CustomResolution", "1080");
	assert.strictEqual(checked("1080p"), true, "typing updates the segments");
	type("CustomResolution", "1600");
	assert.ok(["480p", "720p", "1080p", "1440p", "4K"].every((l) => checked(l) === false), "custom value: no segment");
	type("CustomResolution", "");
	assert.strictEqual(input("CustomResolution").props.value, "", "the field may be empty while typing");
	tree = modal.act(() => input("CustomResolution").props.onBlur());
	assert.strictEqual(input("CustomResolution").props.value, "1600", "blur restores the last valid value");

	type("maxBitrate", "25 000k");
	assert.strictEqual(input("maxBitrate").props.value, "25000", "non-digits are dropped");
	type("minBitrate", "");
	assert.strictEqual(input("minBitrate").props.placeholder, "Auto", "empty bitrate = Discord's default");

	const toggle = () => findAll(tree, (n) => n.type === "SwitchInput")[0];
	tree = modal.act(() => toggle().props.onChange(false));
	assert.strictEqual(input("maxBitrate").props.disabled, true, "bitrate fields follow the toggle");
	tree = modal.act(() => toggle().props.onChange(true));
	assert.strictEqual(input("maxBitrate").props.disabled, false);

	assert.strictEqual(savedData.settings.CustomFPS, 60, "nothing is saved before Apply");
	modalOptions.onConfirm();
	const saved = savedData.settings;
	assert.deepStrictEqual(
		[saved.CustomResolution, saved.CustomFPS, saved.minBitrate, saved.targetBitrate, saved.maxBitrate],
		[1600, 144, -1, 6000, 25000]
	);
	assert.ok(dispatched.some((a) => a.type === "set_fps" && a.fps === 144), "FPS sent to the Go Live modal");
	assert.deepStrictEqual(streamingSettings.initialized.at(-1), {
		resolution: 1600,
		fps: 144,
		preset: 3,
		soundshareEnabled: true,
	});
	assert.deepStrictEqual(
		liveStream.golive,
		{ bitrateMax: 25000000, bitrateMin: null, bitrateTarget: 6000000 },
		"active stream picks up the new bitrate"
	);

	// 5. sharpening: off by default, then on
	assert.strictEqual(tileMemo.type({ userId: "u1" }).props.children.length, 1);
	set("sharpenStreams", true);
	const tile = tileMemo.type({ userId: "u1" });
	assert.strictEqual(tile.props.children.length, 2);
	assert.strictEqual(tile.props.children[0].props.style.filter, "url(#streamtweaks-sharpen-u1)");
	assert.strictEqual(tile.props.children[0].props.style.opacity, 1, "style is merged, not replaced");
	assert.strictEqual(pipModule.Zz({ backgroundKey: "a:b:c:u2" }).props.style.filter, "url(#streamtweaks-sharpen-u2)");

	// 6. stop() restores the originals
	plugin.stop();
	assert.strictEqual(styles.css, null, "styles are removed on stop");
	assert.strictEqual(settingsAllowedModule.areStreamSettingsAllowed(), "original-allowed");
	assert.strictEqual(new CodecConnection().getCodecOptions().videoEncoder, "H264");

	// 7. manual update check with a failing network does not throw
	plugin.start();
	await tick();
	clearTimeout(plugin.updateTimer);
	const updates = plugin.getSettingsPanel().settings.find((c) => c.id === "updates");
	await updates.settings.find((s) => s.id === "checkNow").onClick();
	plugin.stop();
	assert.deepStrictEqual(toasts, ["Update check failed.", "Upstream check failed."]);

	console.log("All tests passed.");
})().catch((err) => {
	console.error("TEST FAILED:", err);
	process.exit(1);
});
