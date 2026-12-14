-- Reads one Roblox file without running its scripts and prints JSON lines: first {"kind":"file", ...}, the file's class
-- counts and the text of its credit labels, then a {"kind":"part", ...} line for each effect, UI object, animation, mesh
-- or script. roblox.mjs runs it: lune run roblox.luau <file>
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local process = require("@lune/process")

local path = process.args[1]
local ext = string.lower(string.match(path, "%.([^%.\\/]+)$") or "")

local ok, parsed = pcall(function()
	local bytes = fs.readFile(path)
	if ext == "rbxl" then
		return { roblox.deserializePlace(bytes) }
	end
	return roblox.deserializeModel(bytes)
end)
if not ok then
	print(serde.encode("json", { kind = "file", ok = false, error = tostring(parsed) }))
	return
end

local GROUPS = {
	effect = {
		ParticleEmitter = true, Beam = true, Trail = true, Fire = true, Smoke = true, Sparkles = true,
		Explosion = true, Highlight = true, BloomEffect = true, ColorCorrectionEffect = true,
		BlurEffect = true, DepthOfFieldEffect = true, SunRaysEffect = true,
	},
	animation = { KeyframeSequence = true, Animation = true },
	model = { MeshPart = true, SpecialMesh = true },
	code = { Script = true, LocalScript = true, ModuleScript = true },
}
local function groupOf(inst)
	local c = inst.ClassName
	for g, set in GROUPS do
		if set[c] then
			return g
		end
	end
	if inst:IsA("GuiObject") or c == "ScreenGui" or c == "SurfaceGui" or c == "BillboardGui" then
		return "ui"
	end
	return nil
end

local db = roblox.getReflectionDatabase()
local SKIP = { Name = true, Parent = true, Archivable = true, ClassName = true, Source = true, Tags = true }
local classInfo = {}
local function infoFor(className)
	local info = classInfo[className]
	if info then
		return info
	end
	local props, defaults = {}, {}
	local chain = {}
	local cur = className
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
				if not SKIP[pname] and (s == "ReadWrite" or s == "Custom") then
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

-- serde.encode refuses strings that are not valid UTF-8, which some asset names and attributes are.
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
	-- An integer such as an asset id stays whole; %.6g would round it.
	if n == math.floor(n) and math.abs(n) < 2 ^ 53 then
		return n
	end
	return tonumber(string.format("%.6g", n))
end
-- A Color3 may go past 1, as an HDR color does, which would print a channel in three digits.
local function byte(x)
	return math.clamp(math.floor(x * 255 + 0.5), 0, 255)
end
local function hex(c)
	return string.format("#%02x%02x%02x", byte(c.R), byte(c.G), byte(c.B))
end
-- A string holding control bytes or not UTF-8 is binary, such as a plugin's curve in an attribute. It is kept whole, as
-- hex, and as little-endian float32s when its length divides into them, which is how those curves are stored.
local BINARY = "[%z\1-\8\14-\31]"
local function binary(s)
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
			return binary(v)
		end
		return v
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
		local rx, ry, rz = v:ToEulerAnglesXYZ()
		return { num(v.X), num(v.Y), num(v.Z), num(math.deg(rx)), num(math.deg(ry)), num(math.deg(rz)) }
	elseif t == "Rect" then
		return { num(v.Min.X), num(v.Min.Y), num(v.Max.X), num(v.Max.Y) }
	elseif t == "BrickColor" then
		return v.Name
	elseif t == "Instance" then
		return san("ref:" .. v.ClassName .. ":" .. v.Name)
	elseif t == "buffer" then
		return "buffer:" .. buffer.len(v) .. " bytes"
	elseif t == "Content" then
		return (string.gsub(tostring(v), "^Content%(Uri=(.*)%)$", "%1"))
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

local MODEL_KEEP = { MeshId = true, MeshContent = true, TextureContent = true, TextureID = true, TextureId = true, Size = true, Scale = true, Offset = true, Material = true, Color = true, Transparency = true, Reflectance = true, MeshType = true, VertexColor = true }
local function nonDefaultProps(inst, group)
	local info = infoFor(inst.ClassName)
	local out = {}
	for pname in info.props do
		if group == "model" and not MODEL_KEEP[pname] then
			continue
		end
		local okp, val = pcall(function()
			return inst[pname]
		end)
		if okp and val ~= nil then
			local dv = info.defaults[pname]
			if dv == nil or not sameValue(val, dv) then
				out[pname] = ser(val)
			end
		end
	end
	return out
end

local function pathOf(inst)
	local parts = {}
	local cur = inst
	local n = 0
	while cur and n < 12 do
		if cur.ClassName == "DataModel" then
			break
		end
		table.insert(parts, 1, san(cur.Name))
		cur = cur.Parent
		n += 1
	end
	return table.concat(parts, "/")
end

local function attrsOf(inst)
	local out, any = {}, false
	for k, v in inst:GetAttributes() do
		out[san(k)] = ser(v)
		any = true
	end
	return any and out or nil
end

local function uiDepth(inst)
	local d, cur = 0, inst.Parent
	while cur do
		if cur:IsA("GuiObject") or cur:IsA("LayerCollector") then
			d += 1
		end
		cur = cur.Parent
	end
	return d
end

-- The mesh asset sits in MeshId or, in newer files, MeshContent; reading the unset one errors.
local function hasMesh(inst)
	for _, p in { "MeshId", "MeshContent" } do
		local okm, v = pcall(function()
			return inst[p]
		end)
		if okm and v ~= nil and tostring(v) ~= "" and tostring(v) ~= "Content(Uri=)" and tostring(v) ~= "Content(None)" then
			return true
		end
	end
	return false
end

local counts, total = {}, 0
local rows = {}
local creditText = {}

-- A place stamps each instance with a UniqueId whose middle eight hex digits count seconds from 2021-01-01 (rbx-dom,
-- rbx_types/src/unique_id.rs), so the newest is about when the file was last worked on. A model's are all zero.
local UNIQUE_EPOCH = 1609459200
local newest = 0
local function stamp(inst)
	local ok, u = pcall(function()
		return tostring(inst.UniqueId)
	end)
	if ok and #u == 32 then
		local t = tonumber(string.sub(u, 17, 24), 16)
		if t and t > newest then
			newest = t
		end
	end
end

-- The classes a script makes by name, which a part's own class and settings don't show.
local function createdBy(src)
	local out, seen = {}, {}
	for c in string.gmatch(src, "Instance%.new%s*%(?%s*[\"']([%w_]+)[\"']") do
		if not seen[c] then
			seen[c] = true
			table.insert(out, c)
		end
	end
	table.sort(out)
	return if #out > 0 then out else nil
end

-- A script's waits, delays, tweens and Emit calls with their literal numbers and the name an Emit is called on, in the
-- order the source writes them, which is not always the order they run: a delay's callback and a loop's body are listed
-- flat, and a wait on a variable is left out. Rows never hold the source, which can carry keys; this holds only numbers
-- and instance names.
local TIMELINE_MAX = 40
local function timelineOf(src)
	-- A newline in front lets a bare wait on the source's first line match the pattern that wants a character before it.
	src = "\n" .. src
	local out, n = {}, 0
	local pos = 1
	while n < TIMELINE_MAX do
		local best, stop, kind, cap1, cap2
		for _, pat in {
			{ "wait", "task%.wait%s*%(%s*([%d%.]+)" },
			{ "wait", "[^%.%w_]wait%s*%(%s*([%d%.]+)" },
			{ "delay", "delay%s*%(%s*([%d%.]+)" },
			{ "tween", "TweenInfo%.new%s*%(%s*([%d%.]+)" },
			{ "emit", "([%w_]+)%s*[%]\"']?%s*:%s*Emit%s*%(%s*([%w_%.]*)" },
			{ "emit", "%[%s*[\"']([^\"']+)[\"']%s*%]%s*:%s*Emit%s*%(%s*([%w_%.]*)" },
		} do
			local s, e, a, b = string.find(src, pat[2], pos)
			if s and (not best or s < best) then
				best, stop, kind, cap1, cap2 = s, e, pat[1], a, b
			end
		end
		if not best then
			break
		end
		local item = kind
		if kind == "emit" then
			item = "emit " .. san(cap1) .. (cap2 and cap2 ~= "" and " " .. san(cap2) or "")
		else
			item = kind .. " " .. cap1
		end
		table.insert(out, item)
		n += 1
		pos = stop + 1
	end
	return if #out > 0 then out else nil
end

-- Where an effect emits from: its Attachment's place on the part, or the part's centre, in studs from its container's
-- primary part, or its first part, since world coordinates say nothing on their own. A model file's container is its root.
-- In a place, what sits in Workspace is laid out in the world, so its container is the instance directly under Workspace
-- and a showcase's parts keep their layout. Elsewhere (ReplicatedStorage, ServerStorage) parts are templates cloned one by
-- one, whose stored places say nothing about each other, so the container is the outermost instance on the path below
-- the service that isn't a Folder: ReplicatedStorage/VFX/<effect> is measured from <effect>. Lune has no
-- Attachment.Position; CFrame carries it.
local function firstPart(root)
	if root:IsA("BasePart") then
		return root
	end
	for _, d in root:GetDescendants() do
		if d:IsA("BasePart") then
			return d
		end
	end
	return nil
end
local anchors = {}
local function anchorOf(d, root)
	if root.ClassName ~= "DataModel" then
		return firstPart(root)
	end
	local chain = { d }
	while chain[#chain].Parent and chain[#chain].Parent.Parent and chain[#chain].Parent.Parent ~= root do
		table.insert(chain, chain[#chain].Parent)
	end
	local top = chain[#chain]
	for i = #chain, 1, -1 do
		if top.Parent.ClassName == "Workspace" then
			break
		end
		if chain[i].ClassName ~= "Folder" then
			top = chain[i]
			break
		end
	end
	if anchors[top] == nil then
		local ok, primary = pcall(function()
			return top:IsA("Model") and top.PrimaryPart
		end)
		anchors[top] = (ok and primary) or firstPart(top) or false
	end
	return anchors[top] or nil
end
local function placeOf(p, anchor)
	local ok, at = pcall(function()
		local world
		if p and p.ClassName == "Attachment" and p.Parent and p.Parent:IsA("BasePart") then
			world = (p.Parent.CFrame * p.CFrame).Position
		elseif p and p:IsA("BasePart") then
			world = p.CFrame.Position
		end
		return world and anchor and world - anchor.CFrame.Position
	end)
	if ok and at then
		return { num(math.round(at.X * 100) / 100), num(math.round(at.Y * 100) / 100), num(math.round(at.Z * 100) / 100) }
	end
	return nil
end

-- An animation's markers, the named moments a game script hooks an effect to, by time.
local function markersOf(seq)
	local out = {}
	for _, kf in seq:GetChildren() do
		for _, m in kf:GetChildren() do
			if m.ClassName == "KeyframeMarker" and #out < TIMELINE_MAX then
				local okt, t = pcall(function()
					return kf.Time
				end)
				table.insert(out, { num(okt and t or 0), san(m.Name) })
			end
		end
	end
	table.sort(out, function(a, b)
		return a[1] < b[1]
	end)
	return if #out > 0 then out else nil
end

-- Roblox puts a default TextChatService into every place; it is not the file's content, so it is not counted.
for _, r in parsed do
	if r.ClassName == "TextChatService" then
		continue
	end
	local list = r:GetDescendants()
	table.insert(list, r)
	for _, d in list do
		total += 1
		stamp(d)
		local c = d.ClassName
		counts[c] = (counts[c] or 0) + 1
		if #creditText < 8 and string.find(string.lower(d.Name), "credit", 1, true) then
			for _, t in d:GetDescendants() do
				if #creditText < 8 and (t.ClassName == "TextLabel" or t.ClassName == "TextButton") then
					table.insert(creditText, san(string.sub(t.Text, 1, 120)))
				end
			end
		end
		local g = groupOf(d)
		if g and not (g == "model" and not hasMesh(d)) then
			local derived
			if c == "KeyframeSequence" then
				local kfs = d:GetChildren()
				local poses, tmax, names, seen = 0, 0, {}, {}
				for _, kf in kfs do
					local okt, t = pcall(function()
						return kf.Time
					end)
					if okt and t > tmax then
						tmax = t
					end
					for _, p in kf:GetDescendants() do
						if p.ClassName == "Pose" then
							poses += 1
							if not seen[p.Name] and #names < 40 then
								seen[p.Name] = true
								table.insert(names, san(p.Name))
							end
						end
					end
				end
				derived = { keyframes = #kfs, poses = poses, length = num(tmax), pose_names = names, markers = markersOf(d) }
			elseif g == "code" then
				local src = d.Source
				local _, lines = string.gsub(src, "\n", "")
				derived = { source_bytes = #src, lines = lines + (#src > 0 and 1 or 0), uses_require = string.find(src, "require", 1, true) ~= nil, creates = createdBy(src), timeline = timelineOf(src) }
			elseif c == "ParticleEmitter" or c == "Beam" or c == "Trail" then
				-- A beam or trail runs between its two attachments; an emitter sits on its parent.
				if c == "ParticleEmitter" then
					local at = placeOf(d.Parent, anchorOf(d, r))
					derived = if at then { at = at } else nil
				else
					local ok0, a0 = pcall(function()
						return d.Attachment0
					end)
					local ok1, a1 = pcall(function()
						return d.Attachment1
					end)
					local anchor = anchorOf(d, r)
					local at = ok0 and a0 and placeOf(a0, anchor)
					local to = ok1 and a1 and placeOf(a1, anchor)
					derived = if at or to then { at = at or nil, to = to or nil } else nil
				end
			elseif g == "ui" then
				derived = { depth = uiDepth(d), children = #d:GetChildren() }
			end
			table.insert(rows, {
				kind = "part",
				part_group = g,
				part_class = c,
				name = san(d.Name),
				path = pathOf(d),
				parent_class = d.Parent and d.Parent.ClassName or nil,
				props = nonDefaultProps(d, g),
				attrs = attrsOf(d),
				derived = derived,
			})
		end
	end
end

print(serde.encode("json", { kind = "file", ok = true, total = total, counts = counts, credit_text = creditText, made = if newest > 0 then newest + UNIQUE_EPOCH else nil }))
for _, row in rows do
	print(serde.encode("json", row))
end
