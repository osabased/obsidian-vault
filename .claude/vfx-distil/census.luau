-- Read-only: where an effect file keeps its timing. Prints one JSON line.
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local process = require("@lune/process")
local serde = require("@lune/serde")

local file = process.args[1]
local ok, roots = pcall(function()
	local bytes = fs.readFile(file)
	if string.sub(file, -5) == ".rbxl" then
		return { roblox.deserializePlace(bytes) }
	end
	return roblox.deserializeModel(bytes)
end)
if not ok then
	print(serde.encode("json", { file = file, ok = false, error = tostring(roots) }))
	return
end

local EFFECT = { ParticleEmitter = true, Beam = true, Trail = true }
local emitters, delays, timedAttrs, markers, kfs, sounds = 0, {}, 0, 0, 0, 0
local names = {}
local scripts = {}
for _, root in roots do
	for _, d in root:GetDescendants() do
		local c = d.ClassName
		if EFFECT[c] then
			emitters += 1
			names[d.Name] = true
			local attrs = d:GetAttributes()
			if attrs.EmitDelay ~= nil then
				delays[tostring(attrs.EmitDelay)] = true
			end
			for k in attrs do
				if string.find(k, "Delay") or string.find(k, "Duration") or k == "EmitCount" then
					timedAttrs += 1
					break
				end
			end
		elseif c == "KeyframeMarker" then
			markers += 1
		elseif c == "KeyframeSequence" then
			kfs += 1
		elseif c == "Sound" then
			sounds += 1
		elseif c == "Script" or c == "LocalScript" or c == "ModuleScript" then
			table.insert(scripts, d.Source)
		end
	end
end

local distinct = 0
for _ in delays do
	distinct += 1
end
local timing, emits, tweens, named = 0, 0, 0, 0
for _, s in scripts do
	local waits = string.find(s, "task.wait", 1, true) or string.find(s, "wait(", 1, true) or string.find(s, "delay(", 1, true)
	local emit = string.find(s, ":Emit(", 1, true)
	local tween = string.find(s, "TweenInfo", 1, true)
	if emit then emits += 1 end
	if tween then tweens += 1 end
	if (waits or tween) and (emit or tween) then
		timing += 1
		for n in names do
			if #n >= 3 and string.find(s, n, 1, true) then
				named += 1
				break
			end
		end
	end
end
print(serde.encode("json", {
	file = file, ok = true, emitters = emitters, emitDelayDistinct = distinct, timedAttrEmitters = timedAttrs,
	scripts = #scripts, timingScripts = timing, timingScriptsNamingEffects = named, emitScripts = emits, tweenScripts = tweens,
	markers = markers, keyframeSequences = kfs, sounds = sounds,
}))
