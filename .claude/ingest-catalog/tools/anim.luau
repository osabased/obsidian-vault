-- Read-only dump of every KeyframeSequence in a Roblox file, pose by pose, for anim.mjs to measure. Never writes the file
-- and runs nothing in it.
--   lune run anim.luau <file>
-- One JSON line per sequence, in the catalog extractor's order (each root's descendants, then the root), so the n-th
-- sequence of a path is the n-th catalog row of that path. Each line: path, loop, priority, the counts the extractor
-- writes (keyframes, poses, length) and keys: time, keyframe name, markers, and per posed part its rotation matrix and
-- position (CFrame components), weight and easing.
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local process = require("@lune/process")

local file = process.args[1]
local bytes = fs.readFile(file)
local roots
if string.lower(string.match(file, "%.([^%.\\/]+)$") or "") == "rbxl" then
	roots = roblox.deserializePlace(bytes):GetChildren()
else
	roots = roblox.deserializeModel(bytes)
end

local function san(s)
	if utf8.len(s) then
		return s
	end
	return (string.gsub(s, "[\128-\255]", "?"))
end
local function r5(n)
	return tonumber(string.format("%.5g", n))
end
local function r6(n)
	return tonumber(string.format("%.6g", n))
end
local function pathOf(inst)
	local parts, cur = {}, inst
	while cur and cur.ClassName ~= "DataModel" do
		table.insert(parts, 1, san(cur.Name))
		cur = cur.Parent
	end
	return table.concat(parts, "/")
end
local function prop(inst, name)
	local ok, v = pcall(function()
		return inst[name]
	end)
	return if ok then v else nil
end

local function sequence(seq)
	local keys, poses, tmax = {}, 0, 0
	local kfs = seq:GetChildren()
	for _, kf in kfs do
		local t = prop(kf, "Time")
		if t == nil then
			continue
		end
		if t > tmax then
			tmax = t
		end
		local key = { t = r6(t), name = san(kf.Name), markers = {}, parts = {} }
		for _, d in kf:GetDescendants() do
			if d.ClassName == "Pose" then
				poses += 1
				local cf = d.CFrame
				local c = { cf:GetComponents() }
				for i, v in c do
					c[i] = r5(v)
				end
				key.parts[san(d.Name)] = {
					cf = c,
					es = tostring(prop(d, "EasingStyle")):match("[^%.]+$"),
					ed = tostring(prop(d, "EasingDirection")):match("[^%.]+$"),
				}
			elseif d.ClassName == "KeyframeMarker" and d.Parent == kf then
				table.insert(key.markers, { name = san(d.Name), value = san(d.Value) })
			end
		end
		table.insert(keys, key)
	end
	table.sort(keys, function(a, b)
		return a.t < b.t
	end)
	return {
		path = pathOf(seq),
		loop = prop(seq, "Loop"),
		priority = tostring(prop(seq, "Priority")):match("[^%.]+$"),
		keyframes = #kfs,
		poses = poses,
		length = r6(tmax),
		keys = keys,
	}
end

for _, r in roots do
	if r.ClassName == "TextChatService" then
		continue
	end
	local list = r:GetDescendants()
	table.insert(list, r)
	for _, d in list do
		if d.ClassName == "KeyframeSequence" then
			print(serde.encode("json", sequence(d)))
		end
	end
end
