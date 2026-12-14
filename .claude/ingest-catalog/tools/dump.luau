-- Read-only dump of a Roblox file for writing effect pages. Never writes the file.
--   lune run dump.luau <file> tree [depth]            the instance tree, classes counted per container
--   lune run dump.luau <file> dump <path prefix>      every instance under the prefix as a JSON line
--   lune run dump.luau <file> src <path prefix>       the Source of every script under the prefix
--   lune run dump.luau <file> count                   every class in the file and its count
--   lune run dump.luau <file> defaults <Class,Class>  a new instance's value of each property, per class
-- dump lines: path, class, props (every scriptable property off its default, plus positions and sizes always),
-- attrs (a binary attribute as hex and as little-endian float32s), derived (keyframes, markers, sound and light data).
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local process = require("@lune/process")

local file, mode, arg = process.args[1], process.args[2] or "tree", process.args[3]
local ext = string.lower(string.match(file, "%.([^%.\\/]+)$") or "")
-- defaults reads no file: a new instance's values depend on its class alone.
local roots
if mode ~= "defaults" then
	local bytes = fs.readFile(file)
	if ext == "rbxl" then
		roots = roblox.deserializePlace(bytes):GetChildren()
	else
		roots = roblox.deserializeModel(bytes)
	end
end

local db = roblox.getReflectionDatabase()
local SKIP = { Name = true, Parent = true, Archivable = true, ClassName = true, Source = true, Tags = true, UniqueId = true, HistoryId = true, SourceAssetId = true }
local ALWAYS = { CFrame = true, Size = true, Position = true, Orientation = true, WorldPosition = false }
-- Read-only in the reflection database but stored in the file: the asset a MeshPart draws.
local READONLY = { MeshContent = true, TextureContent = true }
local classInfo = {}
local function infoFor(className)
	local info = classInfo[className]
	if info then
		return info
	end
	local props, defaults = {}, {}
	local chain, cur = {}, className
	while cur do
		table.insert(chain, 1, cur)
		local cls = db:GetClass(cur)
		cur = cls and cls.Superclass or nil
	end
	for _, cn in chain do
		local cls = db:GetClass(cn)
		if cls then
			for pname, meta in cls.Properties do
				local s = tostring(meta.Scriptability)
				if not SKIP[pname] and (s == "ReadWrite" or s == "Custom" or READONLY[pname]) then
					props[pname] = true
				end
			end
			for pname, dv in cls.DefaultProperties do
				defaults[pname] = dv
			end
		end
	end
	info = { props = props, defaults = defaults }
	classInfo[className] = info
	return info
end

local function san(s)
	if utf8.len(s) then
		return s
	end
	return (string.gsub(s, "[\128-\255]", "?"))
end
local function num(n)
	if n ~= n then
		return "nan"
	elseif n == math.huge then
		return "inf"
	elseif n == -math.huge then
		return "-inf"
	end
	if n == math.floor(n) and math.abs(n) < 2 ^ 53 then
		return n
	end
	return tonumber(string.format("%.6g", n))
end
local function byte(x)
	return math.clamp(math.floor(x * 255 + 0.5), 0, 255)
end
local function hex(c)
	return string.format("#%02x%02x%02x", byte(c.R), byte(c.G), byte(c.B))
end
-- Binary strings as the catalog extractor (tools/ext/extractors/roblox.luau) writes them, so a sheet and the rows it
-- cites agree: whole, as hex, and as little-endian float32s when the length divides into them.
local BINARY = "[%z\1-\8\14-\31]"
local function binaryDecode(s)
	local hx = {}
	for i = 1, #s do
		hx[i] = string.format("%02x", string.byte(s, i))
	end
	local out = { binary_len = #s, hex = table.concat(hx) }
	if #s % 4 == 0 then
		local b, floats = buffer.fromstring(s), {}
		for i = 0, #s - 4, 4 do
			table.insert(floats, num(buffer.readf32(b, i)))
		end
		out.f32 = floats
	end
	return out
end
local function ser(v)
	local t = typeof(v)
	if t == "number" then
		return num(v)
	elseif t == "string" then
		if string.find(v, BINARY) or not utf8.len(v) then
			return binaryDecode(v)
		end
		return san(v)
	elseif t == "boolean" then
		return v
	elseif t == "Vector3" then
		return { num(v.X), num(v.Y), num(v.Z) }
	elseif t == "Vector2" then
		return { num(v.X), num(v.Y) }
	elseif t == "Color3" then
		return hex(v)
	elseif t == "UDim2" then
		return { num(v.X.Scale), num(v.X.Offset), num(v.Y.Scale), num(v.Y.Offset) }
	elseif t == "UDim" then
		return { num(v.Scale), num(v.Offset) }
	elseif t == "NumberRange" then
		return { num(v.Min), num(v.Max) }
	elseif t == "NumberSequence" then
		local out = {}
		for _, k in v.Keypoints do
			table.insert(out, { num(k.Time), num(k.Value), num(k.Envelope) })
		end
		return out
	elseif t == "ColorSequence" then
		local out = {}
		for _, k in v.Keypoints do
			table.insert(out, { num(k.Time), hex(k.Value) })
		end
		return out
	elseif t == "EnumItem" then
		return v.Name
	elseif t == "CFrame" then
		local rx, ry, rz = v:ToOrientation()
		return { pos = { num(v.X), num(v.Y), num(v.Z) }, rot_deg = { num(math.deg(rx)), num(math.deg(ry)), num(math.deg(rz)) } }
	elseif t == "BrickColor" then
		return v.Name
	elseif t == "Instance" then
		return san("ref:" .. v:GetFullName())
	elseif t == "Content" then
		return (string.gsub(tostring(v), "^Content%(Uri=(.*)%)$", "%1"))
	elseif t == "Font" then
		return tostring(v)
	end
	return tostring(v)
end
local function sameValue(a, b)
	if typeof(a) ~= typeof(b) then
		return false
	end
	if typeof(a) == "number" then
		return math.abs(a - b) < 1e-6
	end
	-- A value's text can leave out parts its row keeps, such as a sequence's envelopes, so the written forms must match too.
	return tostring(a) == tostring(b) and serde.encode("json", ser(a)) == serde.encode("json", ser(b))
end
-- Effect, light and sound classes print every property, defaults included, so a page can state Enabled, Rate and the rest.
local FULL = { ParticleEmitter = true, Beam = true, Trail = true, PointLight = true, SpotLight = true, SurfaceLight = true, Sound = true }
local function props(inst)
	local info = infoFor(inst.ClassName)
	local full = FULL[inst.ClassName]
	local out = {}
	for pname in info.props do
		local okp, val = pcall(function()
			return inst[pname]
		end)
		if okp and val ~= nil then
			local dv = info.defaults[pname]
			if full or ALWAYS[pname] or dv == nil or not sameValue(val, dv) then
				out[pname] = ser(val)
			end
		end
	end
	return out
end
local function attrs(inst)
	local out, any = {}, false
	for k, v in inst:GetAttributes() do
		out[san(k)] = ser(v)
		any = true
	end
	return any and out or nil
end
local function pathOf(inst)
	local parts, cur = {}, inst
	while cur and cur.ClassName ~= "DataModel" do
		table.insert(parts, 1, san(cur.Name))
		cur = cur.Parent
	end
	return table.concat(parts, "/")
end

local function find(prefix)
	-- Every root's GetDescendants, filtered, never a lower instance's: Lune lists siblings in another order when it starts
	-- lower down, and sheet.mjs gives instances of one path their catalog ids in the extractor's order, which is this one.
	local out = {}
	for _, r in roots do
		local list = r:GetDescendants()
		table.insert(list, 1, r)
		for _, d in list do
			local p = pathOf(d)
			if prefix == "" or p == prefix or string.sub(p, 1, #prefix + 1) == prefix .. "/" then
				table.insert(out, d)
			end
		end
	end
	return out
end

local SCRIPT = { Script = true, LocalScript = true, ModuleScript = true }
if mode == "tree" then
	local maxDepth = tonumber(arg) or 4
	local function line(inst, depth)
		if inst.ClassName == "TextChatService" then
			return
		end
		local counts = {}
		for _, d in inst:GetDescendants() do
			counts[d.ClassName] = (counts[d.ClassName] or 0) + 1
		end
		local keys = {}
		for k in counts do
			table.insert(keys, k)
		end
		table.sort(keys, function(a, b)
			return counts[a] > counts[b]
		end)
		local summary = {}
		for i = 1, math.min(#keys, 8) do
			table.insert(summary, keys[i] .. " " .. counts[keys[i]])
		end
		print(string.rep("  ", depth) .. san(inst.Name) .. " (" .. inst.ClassName .. ")" .. (#summary > 0 and ("  [" .. table.concat(summary, ", ") .. "]") or ""))
		if depth < maxDepth then
			for _, c in inst:GetChildren() do
				line(c, depth + 1)
			end
		end
	end
	for _, r in roots do
		line(r, 0)
	end
elseif mode == "dump" then
	for _, inst in find(arg or "") do
		if SCRIPT[inst.ClassName] then
			local src = inst.Source
			print(serde.encode("json", { path = pathOf(inst), class = inst.ClassName, attrs = attrs(inst), source_bytes = #src }))
			continue
		end
		local derived
		if inst.ClassName == "KeyframeSequence" then
			local kfs, markers = {}, {}
			for _, kf in inst:GetChildren() do
				if kf.ClassName == "Keyframe" then
					table.insert(kfs, num(kf.Time))
					for _, m in kf:GetChildren() do
						if m.ClassName == "KeyframeMarker" then
							table.insert(markers, { t = num(kf.Time), name = san(m.Name), value = san(m.Value) })
						end
					end
					if kf.Name ~= "Keyframe" then
						table.insert(markers, { t = num(kf.Time), keyframe_name = san(kf.Name) })
					end
				end
			end
			table.sort(kfs)
			derived = { keyframe_times = kfs, markers = markers }
		end
		local row = { path = pathOf(inst), name = san(inst.Name), class = inst.ClassName, props = props(inst), attrs = attrs(inst), derived = derived }
		if inst.ClassName == "Keyframe" or inst.ClassName == "Pose" then
			continue
		end
		print(serde.encode("json", row))
	end
elseif mode == "defaults" then
	-- A new instance's value of each property the dump reads, for the classes named comma-separated in the prefix's place.
	local out = {}
	for cn in string.gmatch(arg or "", "[^,]+") do
		local info = infoFor(cn)
		local d = {}
		for pname in info.props do
			if info.defaults[pname] ~= nil then
				d[pname] = ser(info.defaults[pname])
			end
		end
		out[cn] = d
	end
	print(serde.encode("json", out))
elseif mode == "count" then
	-- Every class in the file with its count, one "Class n" per line.
	local counts = {}
	for _, r in roots do
		counts[r.ClassName] = (counts[r.ClassName] or 0) + 1
		for _, d in r:GetDescendants() do
			counts[d.ClassName] = (counts[d.ClassName] or 0) + 1
		end
	end
	for k, v in counts do
		print(k .. " " .. v)
	end
elseif mode == "src" then
	for _, inst in find(arg or "") do
		if SCRIPT[inst.ClassName] then
			print("===== " .. pathOf(inst) .. " (" .. inst.ClassName .. ")")
			print(inst.Source)
		end
	end
end
