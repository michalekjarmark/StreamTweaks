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

/* ---------- mocked BdApi ---------- */
const savedData = {};
const toasts = [];

function BdApi() {
	return {
		React: {
			createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
			useSyncExternalStore: () => 0,
		},
		Webpack: {
			Filters,
			Stores: { UserStore: { getCurrentUser: () => ({ id: "me" }) } },
			waitForModule: async (filter) => modulesByFilter[filter.tag],
			getBySource: (source) =>
				source === "canStreamWithSettings" ? { declarations: validatorDeclarations } : null,
			getModule: () => null,
			getMangled: (filter) =>
				filter.tag === "src:getCodecOptions" ? { Connection: CodecConnection } : undefined,
			getByKeys: () => null,
			getByStrings: () => null,
		},
		UI: {
			showToast: (message) => toasts.push(message),
			showConfirmationModal: () => {},
			buildSettingsPanel: (config) => config,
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
