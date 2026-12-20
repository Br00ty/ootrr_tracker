# OOTRR Tracker live helper (Windows).
#
# Reads the running game's progress straight from memory, so the tracker sees a check the moment it
# happens instead of when the game next saves, and hands the newest progress.sav to the tracker too
# (items, Link's area), so there is no save folder to pick. Works with Longshot and Hookshot, and with
# the yuzu-family emulators (Lichii, Ryuchii, Eden, yuzu, suyu, citron, sudachi).
#
# It only ever reads: nothing is written to the game or to your files. It answers only this PC
# (http://127.0.0.1:47811), and only the tracker page asks it anything. Close this window to stop it.
#
# Start it from the tracker's Longshot button (paste the command into a PowerShell window), or run
# this file with PowerShell. The memory layout (GameData Bool table and Bool64bitKey records) is the one documented by
# OotrR (github.com/Mozencaz/OotrR, MIT License, src/oot_rando/tracker/live_memory.py), which follows
# Hookshot's own cheat menu and the sloperina practice menu.

$ErrorActionPreference = 'Stop'
try { $Host.UI.RawUI.WindowTitle = 'OOTRR Tracker live helper' } catch {}

if (-not ('OotrrLive' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class OotrrLive
{
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr h, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr address, out MBI info, IntPtr length);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder name, ref uint size);

    [StructLayout(LayoutKind.Sequential)]
    public struct MBI { public ulong BaseAddress; public ulong AllocationBase; public uint AllocationProtect; public uint Align1; public ulong RegionSize; public uint State; public uint Protect; public uint Type; public uint Align2; }

    const ulong HOST_BASE = 0x100000000000UL;       // Hookshot/Longshot: guest memory at this host address
    const ulong GAMEDATA_SLOT = 0x84C9E180UL;       // guest pointer to the holder of the GameDataMgr
    const ulong HOOKSHOT_MAIN = 0x80020000UL;       // where Hookshot keeps the main module
    const uint SEQUENCE_IS_CHILDHOOD = 0xCEA220D3U; // murmur3("Sequence_IsChildhood"): every save has it
    const uint MAX_ITEMS = 1U << 20;
    const int BOOL64_TYPE = 0xC58;                  // GameDataMgr offset of the Bool64bitKey entry (v131072)
    const ulong BOOL64_PROBE = 0xECDC46B409ED7D38UL; // the game's first Gold Skulltula key: every save knows it
    const uint MEM_COMMIT = 0x1000;
    // longshot-game.exe: the game the Longshot launcher (nightly-1065, Dec 2026) builds into
    // %LOCALAPPDATA%\Longshot\data\versions\<id>\builds\<name>, with its files in data\ (no romfs folder: it reads the .nup)
    static readonly string[] PORT_EXES = { "longshot.exe", "hookshot.exe", "longshot-game.exe" };
    static readonly string[] EMULATOR_EXES = { "lichii.exe", "ryuchii.exe", "eden.exe", "yuzu.exe", "suyu.exe", "citron.exe", "sudachi.exe" };

    static IntPtr handle = IntPtr.Zero;
    static string game = "";
    static string gameImage = "";   // the running game's exe, to find a portable install's saves beside it
    static ulong baseAddr = HOST_BASE, slot = GAMEDATA_SLOT;
    static int bool64Offset = -1;
    static DateTime nextScan = DateTime.MinValue;
    static string lastJson = null;
    static DateTime lastRead = DateTime.MinValue;

    // ---------- memory ----------
    static byte[] Raw(ulong host, int size)
    {
        if (size <= 0) return null;
        byte[] buffer = new byte[size];
        IntPtr done;
        if (!ReadProcessMemory(handle, new IntPtr((long)host), buffer, new IntPtr(size), out done) || done.ToInt64() != size) return null;
        return buffer;
    }
    static byte[] Read(ulong guest, int size) { return Raw(baseAddr + guest, size); }
    static ulong U64(ulong guest) { byte[] b = Read(guest, 8); return b == null ? 0 : BitConverter.ToUInt64(b, 0); }
    static uint U32(ulong guest) { byte[] b = Read(guest, 4); return b == null ? 0 : BitConverter.ToUInt32(b, 0); }
    static ulong Pointer(ulong guest) { ulong v = U64(guest); return (v >= 0x10000 && v < (1UL << 48) && (v & 7) == 0) ? v : 0; }

    // index of Bool `key` in the (hash u32, index u32) open-addressing table, or -1
    static long BoolSlot(byte[] table, uint size, uint key)
    {
        for (uint probe = 0; probe < size; probe++)
        {
            uint at = (uint)(((ulong)key + probe) % size);
            uint found = BitConverter.ToUInt32(table, (int)(at * 8));
            if (found == 0) return -1;
            if (found == key) return BitConverter.ToUInt32(table, (int)(at * 8 + 4));
        }
        return -1;
    }

    // true when guest `s` leads to a GameDataMgr whose table knows Sequence_IsChildhood
    static bool ValidSlot(ulong s)
    {
        ulong holder = Pointer(s);
        ulong manager = holder != 0 ? Pointer(holder) : 0;
        byte[] header = manager != 0 ? Read(manager, 48) : null;
        if (header == null) return false;
        uint count = BitConverter.ToUInt32(header, 16), size = BitConverter.ToUInt32(header, 44);
        ulong entries = BitConverter.ToUInt64(header, 24), table = BitConverter.ToUInt64(header, 32);
        if (table == 0 || entries == 0 || size == 0 || size > MAX_ITEMS || count == 0 || count > MAX_ITEMS) return false;
        byte[] raw = Read(table, (int)(size * 8));
        long index = raw != null ? BoolSlot(raw, size, SEQUENCE_IS_CHILDHOOD) : -1;
        return index >= 0 && index < count;
    }

    // ---------- finding the game ----------
    static string ImageOf(IntPtr h)
    {
        StringBuilder name = new StringBuilder(1024);
        uint size = (uint)name.Capacity;
        return QueryFullProcessImageName(h, 0, name, ref size) ? name.ToString() : "";
    }
    static bool IsPortFolder(string folder)
    {
        try
        {
            if (folder == null) return false;
            if (File.Exists(Path.Combine(folder, "image.bin")) && Directory.Exists(Path.Combine(folder, "romfs"))) return true;
            // the launcher's builds: data\image.bin beside a longshot_build.json
            return File.Exists(Path.Combine(folder, @"data\image.bin")) && File.Exists(Path.Combine(folder, "longshot_build.json"));
        }
        catch { return false; }
    }
    static bool IsPort(string image)
    {
        string name = Path.GetFileName(image).ToLowerInvariant();
        if (Array.IndexOf(PORT_EXES, name) >= 0) return true;
        if (!name.EndsWith(".exe")) return false;
        string dir = Path.GetDirectoryName(image);
        if (IsPortFolder(dir)) return true;
        return dir != null && Path.GetFileName(dir).ToLowerInvariant() == "bin" && IsPortFolder(Path.GetDirectoryName(dir));
    }

    static bool EmulatorLayout()
    {
        // the loaded NSO modules: committed regions that start with a MOD0 pointer
        List<ulong> modules = new List<ulong>();
        ulong address = 0;
        MBI info;
        while (VirtualQueryEx(handle, new IntPtr((long)address), out info, new IntPtr(Marshal.SizeOf(typeof(MBI)))) != IntPtr.Zero)
        {
            if (info.State == MEM_COMMIT && info.RegionSize >= 0x1000)
            {
                byte[] head = Raw(info.BaseAddress, 8);
                uint offset = head != null ? BitConverter.ToUInt32(head, 4) : 0;
                if (offset >= 8 && offset < 0x10000000 && (offset & 3) == 0)
                {
                    byte[] magic = Raw(info.BaseAddress + offset, 4);
                    if (magic != null && Encoding.ASCII.GetString(magic) == "MOD0") modules.Add(info.BaseAddress);
                }
            }
            ulong next = info.BaseAddress + info.RegionSize;
            if (next <= address) break;
            address = next;
        }
        ulong off = GAMEDATA_SLOT - HOOKSHOT_MAIN;
        foreach (ulong module in modules)
        {
            byte[] raw = Raw(module + off, 8);
            if (raw == null || BitConverter.ToUInt64(raw, 0) == 0) continue;   // not main, or no game data yet
            for (ulong guest = 0x80000000UL; guest < 0x84000000UL; guest += 0x1000)
            {
                baseAddr = module - guest;
                if (ValidSlot(guest + off)) { slot = guest + off; return true; }
            }
        }
        return false;
    }

    // A port keeps the guest memory at HOST_BASE. Should a build put it elsewhere, look for it: the guest memory is
    // one big reservation, so try the start of each large one (and a few spots into it) as the base, keeping the
    // one where the game data slot leads to the game's save data (ValidSlot).
    static bool FindBase()
    {
        List<ulong> bases = new List<ulong>();
        ulong address = 0x10000;
        MBI info;
        while (VirtualQueryEx(handle, new IntPtr((long)address), out info, new IntPtr(Marshal.SizeOf(typeof(MBI)))) != IntPtr.Zero)
        {
            ulong start = info.AllocationBase;
            if (info.State == MEM_COMMIT && start != 0 && !bases.Contains(start)) bases.Add(start);
            ulong next = info.BaseAddress + info.RegionSize;
            if (next <= address) break;
            address = next;
        }
        foreach (ulong start in bases)
        {
            // the guest address space may start at the reservation, or the reservation may begin at guest 0x80000000
            foreach (ulong b in new ulong[] { start, start - 0x80000000UL, start - 0x80020000UL })
            {
                if (b > start) continue;   // wrapped
                if (Raw(b + GAMEDATA_SLOT, 8) == null) continue;
                baseAddr = b;
                if (ValidSlot(GAMEDATA_SLOT)) { slot = GAMEDATA_SLOT; return true; }
            }
        }
        baseAddr = HOST_BASE;
        return false;
    }

    static bool Alive()
    {
        if (handle == IntPtr.Zero) return false;
        uint code;
        if (GetExitCodeProcess(handle, out code) && code == 259) return true;   // STILL_ACTIVE
        Close();
        return false;
    }
    static void Close()
    {
        if (handle != IntPtr.Zero) CloseHandle(handle);
        handle = IntPtr.Zero; game = ""; bool64Offset = -1;
    }

    static string Attach()
    {
        if (Alive()) return null;
        if (DateTime.UtcNow < nextScan) return "The game isn't running (or hasn't loaded a save yet).";
        nextScan = DateTime.UtcNow.AddSeconds(3);
        foreach (Process p in Process.GetProcesses())
        {
            int pid = p.Id;
            p.Dispose();
            IntPtr h = OpenProcess(0x0010 | 0x0400 | 0x1000, false, pid);   // VM_READ | QUERY_INFORMATION | QUERY_LIMITED
            if (h == IntPtr.Zero) continue;
            string image = ImageOf(h), name = Path.GetFileName(image).ToLowerInvariant();
            handle = h;
            bool ok = false;
            try
            {
                if (Array.IndexOf(EMULATOR_EXES, name) >= 0) ok = EmulatorLayout();
                else if (image.Length > 0 && IsPort(image))
                {
                    baseAddr = HOST_BASE; slot = GAMEDATA_SLOT;
                    ok = Raw(HOST_BASE + GAMEDATA_SLOT, 8) != null && ValidSlot(GAMEDATA_SLOT);   // the launcher shares the exe: keep the game
                    if (!ok && name == "longshot-game.exe") ok = FindBase();   // a launcher build: its memory may sit elsewhere
                }
            }
            catch { ok = false; }
            if (ok) { game = Path.GetFileNameWithoutExtension(image); gameImage = image; nextSaveScan = DateTime.MinValue; Console.WriteLine("Reading " + game + " (process " + pid + ")"); return null; }
            handle = IntPtr.Zero;
            CloseHandle(h);
        }
        return "The game isn't running (or hasn't loaded a save yet).";
    }

    // ---------- the snapshot ----------
    static string Snapshot()
    {
        string why = Attach();
        if (why != null) return "{\"ok\":false,\"why\":" + Str(why) + Saves() + "}";
        ulong holder = U64(slot), manager = holder != 0 ? U64(holder) : 0;
        if (manager == 0) return "{\"ok\":false,\"why\":\"The game has no save loaded yet.\",\"game\":" + Str(game) + Saves() + "}";
        ulong table = U64(manager + 32), entries = U64(manager + 24);
        uint size = U32(manager + 44), count = U32(manager + 16);
        byte[] rawTable = (table != 0 && size > 0 && size <= MAX_ITEMS) ? Read(table, (int)(size * 8)) : null;
        byte[] rawEntries = (entries != 0 && count > 0 && count <= MAX_ITEMS) ? Read(entries, (int)(count * 24)) : null;
        if (rawTable == null || rawEntries == null) { Close(); return "{\"ok\":false,\"why\":\"Unexpected game data (a different game version?).\"" + Saves() + "}"; }
        StringBuilder sb = new StringBuilder();
        sb.Append("{\"ok\":true,\"game\":").Append(Str(game)).Append(",\"bools\":[");
        bool first = true, known = false, child = false;
        for (uint i = 0; i < size; i++)
        {
            uint key = BitConverter.ToUInt32(rawTable, (int)(i * 8)), index = BitConverter.ToUInt32(rawTable, (int)(i * 8 + 4));
            if (key == 0 || index >= count) continue;
            bool on = (rawEntries[index * 24 + 22] & 1) != 0;
            if (key == SEQUENCE_IS_CHILDHOOD) { known = true; child = on; }
            if (!on) continue;
            if (!first) sb.Append(','); first = false;
            sb.Append(key);
        }
        if (!known) { Close(); return "{\"ok\":false,\"why\":\"Game data not recognised (a different game version?).\"" + Saves() + "}"; }
        sb.Append("],\"child\":").Append(child ? "true" : "false").Append(",\"keys\":");
        sb.Append(Bool64(manager));
        try { sb.Append(Where(manager)); } catch { }
        sb.Append(Saves()).Append('}');
        return sb.ToString();
    }

    // ---------- where Link is, live: Player_Pos_For_Map (Vector3) and Sequence_CurrentBanc (String64) ----------
    // Their type tables sit in the GameDataMgr's first 4 KB, shaped like the Bool one (count u32 at +0,
    // entries u64 at +8, table u64 at +16, size u32 at +28). Found with the research probe (Longshot v3,
    // 2026-11-16): Vector3 entries are 64 bytes with the current value at +36; String64 entries are 264
    // bytes with the current text at +116. The game updates both as Link moves, between saves.
    const uint PLAYER_POS = 0x960AD56AU, CURRENT_BANC = 0x1D6189DAU;
    // Player_Rot_For_Map: the way Link faces, in degrees (0 = north on the map, 90 = west, 180/-180 = south).
    // Float table entries are 40 bytes with the current value at +28 (found 2026-11-22 in the 2026-11-16 probe:
    // it follows his walking direction while he moves)
    const uint PLAYER_ROT = 0xA4AEE8CDU;
    const uint TOKENS = 0x04735978U;   // PouchData.Item_Token_Gold.StockNum (Int)
    const uint MAX_LIFE = 0xFBE01DA1U, HEART_PIECES = 0x51EC97B3U;   // PlayerStatus.MaxLife, PouchData.Obj_Heart_Piece.StockNum (Int)
    static Dictionary<uint, int[]> typed = new Dictionary<uint, int[]>();   // hash -> [table offset, index]
    static ulong typedFor = 0;
    static ulong TypedValue(ulong manager, uint hash, int stride, int off)
    {
        if (typedFor != manager) { typed.Clear(); typedFor = manager; }
        int[] at;
        if (!typed.TryGetValue(hash, out at))
        {
            at = null;
            byte[] head = Read(manager, 0x1000);
            for (int o = 0; head != null && at == null && o + 32 <= head.Length; o += 8)
            {
                uint count = BitConverter.ToUInt32(head, o), size = BitConverter.ToUInt32(head, o + 28);
                ulong entries = BitConverter.ToUInt64(head, o + 8), table = BitConverter.ToUInt64(head, o + 16);
                if (count == 0 || count > 4096 || size == 0 || size > 8192 || entries == 0 || table == 0 || (entries & 3) != 0 || (table & 3) != 0 || entries >= (1UL << 48) || table >= (1UL << 48)) continue;
                byte[] raw = Read(table, (int)(size * 8));
                if (raw == null) continue;
                long ix = BoolSlot(raw, size, hash);
                if (ix >= 0 && ix < count) at = new int[] { o, (int)ix };
            }
            if (at == null) return 0;   // not found yet: look again next time
            typed[hash] = at;
        }
        ulong e = U64(manager + (ulong)at[0] + 8);
        return e == 0 ? 0 : e + (ulong)((long)at[1] * stride + off);
    }
    static string Where(ulong manager)
    {
        StringBuilder sb = new StringBuilder();
        ulong pa = TypedValue(manager, PLAYER_POS, 64, 36);
        byte[] pv = pa != 0 ? Read(pa, 12) : null;
        if (pv != null)
        {
            float x = BitConverter.ToSingle(pv, 0), y = BitConverter.ToSingle(pv, 4), z = BitConverter.ToSingle(pv, 8);
            if (!float.IsNaN(x) && !float.IsNaN(y) && !float.IsNaN(z) && Math.Abs(x) < 1e6 && Math.Abs(y) < 1e6 && Math.Abs(z) < 1e6)
                sb.Append(",\"pos\":[").Append(x.ToString("R", CultureInfo.InvariantCulture)).Append(',').Append(y.ToString("R", CultureInfo.InvariantCulture)).Append(',').Append(z.ToString("R", CultureInfo.InvariantCulture)).Append(']');
        }
        ulong ra = TypedValue(manager, PLAYER_ROT, 40, 28);
        byte[] rv = ra != 0 ? Read(ra, 4) : null;
        if (rv != null)
        {
            float r = BitConverter.ToSingle(rv, 0);
            if (!float.IsNaN(r) && Math.Abs(r) <= 360) sb.Append(",\"rot\":").Append(r.ToString("R", CultureInfo.InvariantCulture));
        }
        // the Gold Skulltula Token count (Int PouchData.Item_Token_Gold.StockNum; Int entries are 40 bytes like the
        // Float ones, value at +28): items otherwise come from the last save, so a token taken since showed one
        // short (2026-11-24: 69 in game, 68 on the tracker)
        ulong ta = TypedValue(manager, TOKENS, 40, 28);
        byte[] tv = ta != 0 ? Read(ta, 4) : null;
        if (tv != null)
        {
            int n = BitConverter.ToInt32(tv, 0);
            if (n >= 0 && n <= 100) sb.Append(",\"tokens\":").Append(n);
        }
        // heart pieces the same way (PlayerStatus.MaxLife in quarters, and the pieces held toward the next heart),
        // so a Piece of Heart or Heart Container taken since the last save counts at once (boss Hearts wait on it)
        ulong la = TypedValue(manager, MAX_LIFE, 40, 28), pa2 = TypedValue(manager, HEART_PIECES, 40, 28);
        byte[] lv = la != 0 ? Read(la, 4) : null, hv = pa2 != 0 ? Read(pa2, 4) : null;
        if (lv != null && hv != null)
        {
            int life = BitConverter.ToInt32(lv, 0), pieces = BitConverter.ToInt32(hv, 0);
            if (life >= 12 && life <= 80 && pieces >= 0 && pieces <= 3) sb.Append(",\"life\":").Append(life).Append(",\"pieces\":").Append(pieces);
        }
        ulong ma = TypedValue(manager, CURRENT_BANC, 264, 116);
        byte[] mv = ma != 0 ? Read(ma, 64) : null;
        if (mv != null)
        {
            int end = Array.IndexOf(mv, (byte)0);
            string map = Encoding.ASCII.GetString(mv, 0, end < 0 ? mv.Length : end);
            bool plain = map.Length > 0;
            foreach (char c in map) if (!(char.IsLetterOrDigit(c) || c == '_' || c == '/')) plain = false;
            if (plain) sb.Append(",\"map\":").Append(Str(map.Substring(map.LastIndexOf('/') + 1)));   // "LostWood/LostWood_Child" -> "LostWood_Child"
        }
        return sb.ToString();
    }

    // the set Bool64bitKey flags (skulltulas, free-standing items…), as decimal strings; null when unreadable
    static string Bool64(ulong manager)
    {
        List<int> offsets = new List<int>();
        if (bool64Offset >= 0) offsets.Add(bool64Offset);
        offsets.Add(BOOL64_TYPE);
        for (int o = 0xC08; o < 0xD08; o += 8) if (o != BOOL64_TYPE) offsets.Add(o);
        foreach (int offset in offsets)
        {
            uint count = U32(manager + (ulong)offset);
            ulong records = U64(manager + (ulong)offset + 8);
            if (count == 0 || count > MAX_ITEMS || records == 0 || (records & 7) != 0) continue;
            byte[] raw = Read(records, (int)(count * 16));
            if (raw == null) continue;
            // the game's own keys come first, sorted; a seed's keys are appended after them
            int sortedEnd = (int)count;
            for (int i = 1; i < count; i++) if (BitConverter.ToUInt64(raw, i * 16) <= BitConverter.ToUInt64(raw, (i - 1) * 16)) { sortedEnd = i; break; }
            int lo = 0, hi = sortedEnd - 1;
            bool probe = false;
            while (lo <= hi)
            {
                int mid = (lo + hi) / 2;
                ulong k = BitConverter.ToUInt64(raw, mid * 16);
                if (k == BOOL64_PROBE) { probe = true; break; }
                if (k < BOOL64_PROBE) lo = mid + 1; else hi = mid - 1;
            }
            if (!probe) continue;
            bool64Offset = offset;
            StringBuilder sb = new StringBuilder("[");
            bool first = true;
            for (int i = 0; i < count; i++)
            {
                if (raw[i * 16 + 12] != 1) continue;
                if (!first) sb.Append(','); first = false;
                sb.Append('"').Append(BitConverter.ToUInt64(raw, i * 16)).Append('"');
            }
            return sb.Append(']').ToString();
        }
        bool64Offset = -1;
        return "null";
    }

    // ---------- the newest progress.sav ----------
    // folders the Longshot launcher (Dec 2026) lists: the game folders of its mod profiles and builds, and its save
    // sources ("user": the folder holding save\)
    static List<string> LauncherFolders(string key = "folder")
    {
        List<string> outList = new List<string>();
        try
        {
            string home = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "", "LongshotLauncher");
            if (!Directory.Exists(home)) return outList;
            foreach (string file in Directory.GetFiles(home, "*.json"))
            {
                string text = File.ReadAllText(file);
                string pattern = key == "user" ? "\"user\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"" : "\"(?:folder:((?:[^\"\\\\]|\\\\.)*)\"|folder\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\")";
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text, pattern))
                {
                    string v = m.Groups[1].Success && m.Groups[1].Value.Length > 0 ? m.Groups[1].Value : (m.Groups.Count > 2 ? m.Groups[2].Value : "");
                    v = v.Replace("\\\\", "\\");
                    if (v.Length > 0 && !outList.Contains(v)) outList.Add(v);
                }
            }
        }
        catch { }
        return outList;
    }

    // the new Longshot launcher's profiles: %LOCALAPPDATA%\Longshot\data\profiles\<profile> (saves, mods)
    static List<string> LongshotProfiles()
    {
        List<string> outList = new List<string>();
        try
        {
            string dir = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "", @"Longshot\data\profiles");
            if (Directory.Exists(dir)) foreach (string d in Directory.GetDirectories(dir)) outList.Add(d);
        }
        catch { }
        return outList;
    }
    static List<string> SaveRoots()
    {
        List<string> roots = new List<string>();
        string home = Environment.GetEnvironmentVariable("USERPROFILE") ?? "", appdata = Environment.GetEnvironmentVariable("APPDATA") ?? "";
        // Longshot and Hookshot keep their saves in %APPDATA%\<name>\save (Longshot's log: "fs: mounted save");
        // older Longshot builds used %USERPROFILE%\Games\Longshot\user\save
        roots.Add(Path.Combine(appdata, @"Longshot\save"));
        // the new Longshot launcher (2026-12): %LOCALAPPDATA%\Longshot\data\profiles\<profile>\saves\save
        // (its save-work beside it is a working copy, left out)
        foreach (string prof in LongshotProfiles()) roots.Add(Path.Combine(prof, @"saves\save"));
        foreach (string u in LauncherFolders("user")) roots.Add(Path.Combine(u, "save"));
        roots.Add(Path.Combine(appdata, @"Hookshot\save"));
        roots.Add(Path.Combine(home, @"Games\Longshot\user\save"));
        foreach (string emu in new string[] { "lichii", "ryuchii", "eden", "yuzu", "suyu", "citron", "sudachi" })
            roots.Add(Path.Combine(appdata, emu + @"\nand\user\save"));
        // a portable Longshot keeps its saves beside the game ("user" in the game folder, or the portable
        // launcher's LongshotLauncher-data): look next to the running exe and a few folders up
        try
        {
            string dir = gameImage.Length > 0 ? Path.GetDirectoryName(gameImage) : null;
            for (int up = 0; up < 4 && !string.IsNullOrEmpty(dir); up++)
            {
                foreach (string sub in new string[] { "user", "save", "LongshotLauncher-data" }) roots.Add(Path.Combine(dir, sub));
                dir = Path.GetDirectoryName(dir);
            }
        }
        catch { }
        // any folder the player names: $env:OOTRR_SAVES = 'D:\Longshot\user'; (several with ;) before the start command
        foreach (string s in (Environment.GetEnvironmentVariable("OOTRR_SAVES") ?? "").Split(';'))
            if (s.Trim().Length > 0) roots.Add(Environment.ExpandEnvironmentVariables(s.Trim().Trim('"')));
        return roots;
    }
    // ---------- the save folder the running game mounted ----------
    // Longshot logs it: "<game folder>\diagnostics\logs\longshot_log.txt" has "fs: mounted save: -> <folder>"
    // (the launcher build, Dec 2026: the profile's saves\save-work\<id>, a working copy of saves\save that the
    // launcher copies back when the game closes, so only save-work is current while it runs). Read from the
    // running game's own log, so the tracker follows the Longshot it reads, whichever install that is.
    static string mounted = "";
    static string mountedFrom = "";   // the log it came from
    static DateTime nextMountCheck = DateTime.MinValue;
    static string MountedSave()
    {
        if (game.Length == 0 || gameImage.Length == 0) { mounted = ""; return ""; }
        if (DateTime.UtcNow < nextMountCheck) return mounted;
        nextMountCheck = DateTime.UtcNow.AddSeconds(5);
        try
        {
            string dir = Path.GetDirectoryName(gameImage);
            List<string> logs = new List<string>();
            for (int up = 0; up < 3 && !string.IsNullOrEmpty(dir); up++)
            {
                foreach (string sub in new string[] { @"diagnostics\logs", "logs", @"user\logs", "" })
                {
                    string d = sub.Length > 0 ? Path.Combine(dir, sub) : dir;
                    if (Directory.Exists(d)) foreach (string f in Directory.GetFiles(d, "longshot_log*.txt")) logs.Add(f);
                }
                dir = Path.GetDirectoryName(dir);
            }
            // the log being written now (the newest); the numbered ones are older runs
            logs.Sort((a, b) => File.GetLastWriteTimeUtc(b).CompareTo(File.GetLastWriteTimeUtc(a)));
            foreach (string log in logs)
            {
                string found = MountLine(log);
                if (found.Length > 0) { if (found != mounted) Console.WriteLine("The game's save folder (its log): " + found); mounted = found; mountedFrom = log; return mounted; }
                break;   // only the current log counts: an older run's folder may not be this one's
            }
        }
        catch { }
        mounted = "";
        return "";
    }
    static string MountLine(string log)
    {
        const string KEY = "fs: mounted save: -> ";
        string last = "";
        using (FileStream fs = new FileStream(log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (StreamReader r = new StreamReader(fs))
        {
            // the line comes early (the first few hundred); a long run's log can be big, so stop after 8 MB
            long limit = 8L << 20;
            string line;
            while ((line = r.ReadLine()) != null && fs.Position <= limit + 65536)
            {
                int i = line.IndexOf(KEY, StringComparison.Ordinal);
                if (i >= 0) last = line.Substring(i + KEY.Length).Trim().Trim('"');
                if (fs.Position > limit) break;
            }
        }
        if (last.Length == 0) return "";
        last = Environment.ExpandEnvironmentVariables(last);
        return Directory.Exists(last) ? last : "";
    }
    // A working copy starts as a byte-for-byte copy of every slot, all written at the game's start: until the game
    // saves a slot, rank it by its original's time (saves\save\... beside saves\save-work\...), so the slot played
    // last still wins over the one copied last.
    static Dictionary<string, long> copyTimes = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
    static long RankTime(FileInfo f)
    {
        long t = f.LastWriteTimeUtc.Ticks;
        string p = f.FullName;
        int i = p.IndexOf(@"\save-work\", StringComparison.OrdinalIgnoreCase);
        if (i < 0) return t;
        string key = p + "|" + t + "|" + f.Length;
        long known;
        if (copyTimes.TryGetValue(key, out known)) return known;
        long rank = t;
        try
        {
            FileInfo o = new FileInfo(p.Substring(0, i) + @"\save\" + p.Substring(i + 11));
            if (o.Exists && o.Length == f.Length && o.LastWriteTimeUtc.Ticks < t)
            {
                byte[] a = ReadShared(f.FullName), b = ReadShared(o.FullName);
                bool same = a != null && b != null && a.Length == b.Length;
                for (int k = 0; same && k < a.Length; k++) if (a[k] != b[k]) same = false;
                if (same) rank = o.LastWriteTimeUtc.Ticks;
            }
        }
        catch { }
        copyTimes[key] = rank;
        return rank;
    }
    static byte[] ReadShared(string path)
    {
        try
        {
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                byte[] b = new byte[fs.Length]; int n = 0, k;
                while (n < b.Length && (k = fs.Read(b, n, b.Length - n)) > 0) n += k;
                return n == b.Length ? b : null;
            }
        }
        catch { return null; }
    }
    static void FindNewestRanked(DirectoryInfo dir, int depth, ref FileInfo best, ref long bestRank)
    {
        try
        {
            foreach (FileInfo f in dir.GetFiles("progress.sav")) { long r = RankTime(f); if (best == null || r > bestRank) { best = f; bestRank = r; } }
            if (depth < 6) foreach (DirectoryInfo d in dir.GetDirectories()) FindNewestRanked(d, depth + 1, ref best, ref bestRank);
        }
        catch { }
    }

    static FileInfo newest = null;
    static string saidSave = null;   // the save last named in this window ("" for none)
    static DateTime nextSaveScan = DateTime.MinValue;
    static void FindNewest(DirectoryInfo dir, int depth, ref FileInfo best)
    {
        try
        {
            foreach (FileInfo f in dir.GetFiles("progress.sav")) if (best == null || f.LastWriteTimeUtc > best.LastWriteTimeUtc) best = f;
            if (depth < 6) foreach (DirectoryInfo d in dir.GetDirectories()) FindNewest(d, depth + 1, ref best);
        }
        catch { }
    }
    static FileInfo NewestSave()
    {
        if (DateTime.UtcNow >= nextSaveScan)
        {
            nextSaveScan = DateTime.UtcNow.AddSeconds(1);
            FileInfo best = null;
            // the folder the running game mounted first: then no other install's newer save can take over
            string m = MountedSave();
            if (m.Length > 0) { long rank = 0; FindNewestRanked(new DirectoryInfo(m), 0, ref best, ref rank); }
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (best == null) foreach (string root in SaveRoots()) if (seen.Add(root) && Directory.Exists(root)) FindNewest(new DirectoryInfo(root), 0, ref best);
            string now = best != null ? best.FullName : "";
            if (saidSave != now) Console.WriteLine(best != null ? "Save: " + now : "No progress.sav found yet. For a portable Longshot or saves somewhere else, see the tracker's Longshot window.");
            saidSave = now;
            newest = best;
        }
        if (newest != null) newest.Refresh();
        return newest != null && newest.Exists ? newest : null;
    }
    static string Saves()
    {
        FileInfo f = NewestSave();
        if (f == null)
        {
            // where it looked, for the tracker to show
            StringBuilder sb = new StringBuilder(",\"save\":null,\"looked\":[");
            bool first = true;
            foreach (string r in SaveRoots()) { if (!first) sb.Append(','); first = false; sb.Append(Str(r)); }
            return sb.Append(']').Append(ModSeedJson()).ToString();
        }
        bool fromGame = mounted.Length > 0 && f.FullName.StartsWith(mounted, StringComparison.OrdinalIgnoreCase);
        return ",\"save\":{\"slot\":" + Str(f.Directory.Name) + ",\"path\":" + Str(f.FullName) + ",\"sig\":" + Str(f.LastWriteTimeUtc.Ticks + ":" + f.Length) + ",\"fromGame\":" + (fromGame ? "true" : "false") + "}" + ModSeedJson();
    }

    // ---------- the seed file inside the Longshot mod ----------
    // OOTRR writes Seed.ootrr into the mod it builds (mods/<name>/Seed.ootrr beside its romfs; Longshot also loads
    // mods nested as mods/contents/<title id>/<name>). Longshot's mods folder sits in the game folder, beside bin\
    // with longshot.exe in it: the installer puts that in %USERPROFILE%\Games\Longshot\<channel>\<version>, a
    // portable copy anywhere. So: the running game's folder and a few above it, the installer's folders, the
    // folders above any save folder the player named, and $env:OOTRR_MODS. Only one OOTRR mod is meant to be on at a
    // time; if there are more, the newest seed file wins.
    static List<string> ModRoots()
    {
        List<string> roots = new List<string>();
        string home = Environment.GetEnvironmentVariable("USERPROFILE") ?? "";
        try
        {
            string dir = gameImage.Length > 0 ? Path.GetDirectoryName(gameImage) : null;
            for (int up = 0; up < 4 && !string.IsNullOrEmpty(dir); up++) { roots.Add(Path.Combine(dir, "mods")); dir = Path.GetDirectoryName(dir); }
        }
        catch { }
        try
        {
            string games = Path.Combine(home, @"Games\Longshot");
            if (Directory.Exists(games))
                foreach (string a in Directory.GetDirectories(games))
                {
                    roots.Add(Path.Combine(a, "mods"));
                    foreach (string b in Directory.GetDirectories(a)) roots.Add(Path.Combine(b, "mods"));
                }
        }
        catch { }
        // the Longshot launcher's mod profiles (%LOCALAPPDATA%\LongshotLauncher\<channel>-mods-v1.json: "folder:<game folder>")
        // and its builds (builds.json "folder"): their mods folders
        foreach (string f in LauncherFolders()) roots.Add(Path.Combine(f, "mods"));
        foreach (string prof in LongshotProfiles()) roots.Add(Path.Combine(prof, "mods"));
        foreach (string s in ((Environment.GetEnvironmentVariable("OOTRR_SAVES") ?? "") + ";" + (Environment.GetEnvironmentVariable("OOTRR_MODS") ?? "")).Split(';'))
        {
            if (s.Trim().Length == 0) continue;
            try
            {
                string dir = Environment.ExpandEnvironmentVariables(s.Trim().Trim('"'));
                if (Path.GetFileName(dir).ToLowerInvariant() == "mods") roots.Add(dir);
                for (int up = 0; up < 3 && !string.IsNullOrEmpty(dir); up++) { roots.Add(Path.Combine(dir, "mods")); dir = Path.GetDirectoryName(dir); }
            }
            catch { }
        }
        return roots;
    }
    static FileInfo modSeed = null;
    static string saidMod = null;
    static DateTime nextModScan = DateTime.MinValue;
    static void FindSeed(DirectoryInfo dir, int depth, ref FileInfo best)
    {
        try
        {
            foreach (FileInfo f in dir.GetFiles("*.*ootrr"))
            {
                string n = f.Name.ToLowerInvariant();
                if ((n.EndsWith(".ootrr") || n.EndsWith(".apootrr")) && (best == null || f.LastWriteTimeUtc > best.LastWriteTimeUtc)) best = f;
            }
            if (depth < 4) foreach (DirectoryInfo d in dir.GetDirectories()) if (d.Name.ToLowerInvariant() != "romfs" && d.Name.ToLowerInvariant() != "exefs") FindSeed(d, depth + 1, ref best);
        }
        catch { }
    }
    static FileInfo ModSeed()
    {
        if (DateTime.UtcNow >= nextModScan)
        {
            nextModScan = DateTime.UtcNow.AddSeconds(5);
            FileInfo best = null;
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string root in ModRoots()) if (seen.Add(root) && Directory.Exists(root)) FindSeed(new DirectoryInfo(root), 0, ref best);
            string now = best != null ? best.FullName : "";
            if (saidMod != now && best != null) Console.WriteLine("Seed file in the mod: " + now);
            saidMod = now;
            modSeed = best;
        }
        if (modSeed != null) modSeed.Refresh();
        return modSeed != null && modSeed.Exists ? modSeed : null;
    }
    static string ModSeedJson()
    {
        FileInfo f = ModSeed();
        if (f == null) return "";
        // the mod's folder name: the folder that holds the seed file
        return ",\"modSeed\":{\"mod\":" + Str(f.Directory.Name) + ",\"path\":" + Str(f.FullName) + ",\"sig\":" + Str(f.LastWriteTimeUtc.Ticks + ":" + f.Length) + "}";
    }

    // the mod's English message archive (its gossip stones say the hints as the game shows them) and the game's
    // zstd dictionaries to unpack it (romfs\Pack\ZsDic.pack.zs in the game folder that holds the mods folder)
    static string ModText()
    {
        FileInfo f = ModSeed();
        if (f == null) return null;
        foreach (string lang in new string[] { "USen", "EUen" })
        {
            string p = Path.Combine(f.DirectoryName, @"romfs\Mals\" + lang + ".Product.110.sarc.zs");
            if (File.Exists(p)) return p;
        }
        return null;
    }
    static string ZsDic()
    {
        List<string> dirs = new List<string>();
        FileInfo f = ModSeed();
        try { string d = f != null ? f.DirectoryName : null; for (int up = 0; up < 5 && !string.IsNullOrEmpty(d); up++) { d = Path.GetDirectoryName(d); if (!string.IsNullOrEmpty(d)) dirs.Add(d); } } catch { }
        try { string d = gameImage.Length > 0 ? Path.GetDirectoryName(gameImage) : null; for (int up = 0; up < 3 && !string.IsNullOrEmpty(d); up++) { dirs.Add(d); d = Path.GetDirectoryName(d); } } catch { }
        foreach (string d in dirs)
        {
            string p = Path.Combine(d, @"romfs\Pack\ZsDic.pack.zs");
            if (File.Exists(p)) return p;
        }
        return null;
    }
    // The new Longshot launcher runs the game straight from the player's .nup (profile.json "game", in the profile
    // folder that holds the mods folder), so there's no loose ZsDic: read it out of the .nup instead. The bytes are
    // handed over as stored (the page unpacks them). Read once per game file.
    static string nupDicFor = null; static byte[] nupDic = null;
    static byte[] NupZsDic()
    {
        try
        {
            FileInfo f = ModSeed();
            if (f == null || f.Directory == null || f.Directory.Parent == null || f.Directory.Parent.Parent == null) return null;
            string prof = Path.Combine(f.Directory.Parent.Parent.FullName, "profile.json");
            if (!File.Exists(prof)) return null;
            System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(File.ReadAllText(prof), "\"game\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
            if (!m.Success) return null;
            string game = System.Text.RegularExpressions.Regex.Unescape(m.Groups[1].Value);
            if (game.StartsWith(@"\\?\")) game = game.Substring(4);
            if (!game.EndsWith(".nup", StringComparison.OrdinalIgnoreCase) || !File.Exists(game)) return null;
            string sig = game + "|" + new FileInfo(game).LastWriteTimeUtc.Ticks;
            if (sig == nupDicFor) return nupDic;
            nupDic = NupFile(game, new string[] { "Pack", "ZsDic.pack.zs" }); nupDicFor = sig;
            return nupDic;
        }
        catch { return null; }
    }
    // one file of a .nup game package (format 1, as the page's Nup.open reads it): looked for in the newest game
    // package's romfs, then in the base under it
    static byte[] NupFile(string path, string[] parts)
    {
        using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            Func<long, int, byte[]> at = (from, want) => { byte[] b = new byte[want]; fs.Position = from; int got = 0; while (got < want) { int n = fs.Read(b, got, want - got); if (n <= 0) throw new IOException("short .nup"); got += n; } return b; };
            byte[] h = at(0, 0x80);
            if (h[0] != 0x4e || h[1] != 0x55 || h[2] != 0x50 || h[3] != 1) return null;
            long tocOff = BitConverter.ToInt64(h, 8), tocSize = BitConverter.ToInt64(h, 0x10); int pkgCount = BitConverter.ToInt32(h, 0x48);
            if (tocSize <= 0 || tocSize > (1 << 30) || tocOff + tocSize > fs.Length) return null;
            byte[] toc = at(tocOff, (int)tocSize);
            if (toc[0] != 0x54 || toc[1] != 0x4f || toc[2] != 0x43) return null;
            long dirCount = BitConverter.ToInt64(toc, 8), fileCount = BitConverter.ToInt64(toc, 0x10), poolOff = BitConverter.ToInt64(toc, 0x18);
            int dirs = 0x30 + pkgCount * 0x40, files = dirs + (int)dirCount * 0x18, kids = files + (int)fileCount * 0x50;
            Func<int, string> name = (rec) => Encoding.UTF8.GetString(toc, (int)poolOff + BitConverter.ToInt32(toc, rec), BitConverter.ToInt32(toc, rec + 4));
            // the game packages (kind 0 base, 1 update), newest first
            List<int> pk = new List<int>();
            for (int i = 0; i < pkgCount; i++) { int o = 0x30 + i * 0x40; if ((toc[o + 0x18] == 0 || toc[o + 0x18] == 1) && BitConverter.ToUInt32(toc, o + 0x10) != 0xffffffff) pk.Add(o); }
            pk.Sort((a, b) => BitConverter.ToUInt32(toc, b + 0x14).CompareTo(BitConverter.ToUInt32(toc, a + 0x14)));
            foreach (int o in pk)
            {
                long d = BitConverter.ToUInt32(toc, o + 0x10);
                for (int step = 0; step < parts.Length && d >= 0; step++)
                {
                    int dn = dirs + (int)d * 0x18, first = BitConverter.ToInt32(toc, dn + 8), count = BitConverter.ToInt32(toc, dn + 12);
                    long next = -1;
                    for (int c = first; c < first + count && kids + c * 4 + 4 <= poolOff; c++)
                    {
                        long k = BitConverter.ToUInt32(toc, kids + c * 4);
                        bool last = step == parts.Length - 1;
                        if (!last && k < dirCount && name(dirs + (int)k * 0x18) == parts[step]) { next = k; break; }
                        if (last && k >= dirCount && k < dirCount + fileCount)
                        {
                            int fo = files + (int)(k - dirCount) * 0x50;
                            if (name(fo) != parts[step]) continue;
                            long stored = BitConverter.ToInt64(toc, fo + 0x18), off = BitConverter.ToInt64(toc, fo + 0x10);
                            if (stored <= 0 || stored > (64 << 20) || off + stored > fs.Length) return null;
                            return at(off, (int)stored);
                        }
                    }
                    d = next;
                }
            }
            return null;
        }
    }
    static byte[] ReadAll(string p)
    {
        if (p == null) return null;
        try { using (FileStream fs = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { byte[] data = new byte[fs.Length]; int at = 0; while (at < data.Length) { int n = fs.Read(data, at, data.Length - at); if (n <= 0) break; at += n; } return data; } }
        catch { return null; }
    }

    static string Str(string s)
    {
        StringBuilder sb = new StringBuilder("\"");
        foreach (char c in s ?? "")
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    // ---------- a tiny HTTP server on 127.0.0.1 ----------
    static void Respond(NetworkStream stream, string status, string type, byte[] body, string extra)
    {
        string head = "HTTP/1.1 " + status + "\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: *\r\n"
            + "Access-Control-Allow-Private-Network: true\r\n"
            + "Access-Control-Expose-Headers: X-Save-Slot\r\n"
            + "Access-Control-Max-Age: 600\r\n"
            + "Cache-Control: no-store\r\n"
            + (type != null ? "Content-Type: " + type + "\r\n" : "")
            + (extra ?? "")
            + "Content-Length: " + (body != null ? body.Length : 0) + "\r\n"
            + "Connection: close\r\n\r\n";
        byte[] h = Encoding.ASCII.GetBytes(head);
        stream.Write(h, 0, h.Length);
        if (body != null && body.Length > 0) stream.Write(body, 0, body.Length);
    }

    // ---------- Archipelago rooms on the player's network ----------
    // The tracker page is https (the website, and the app's https://tracker.ootrr), and a room that Archipelago's
    // MultiServer hosts on another PC is plain ws://, which an https page may not open. It may open ws:// to this
    // PC, so the page connects here (/ap?to=host:port) and this passes the bytes on, both ways, unchanged. Only for
    // the tracker's own pages, and only as a WebSocket. (The app used a browser flag for this, which got it flagged
    // by Windows Defender, 2026-11-30.) Any address a room can be at: at first only the player's own network, but
    // friends reach a room hosted on someone's PC over Hamachi (25.x), Radmin VPN (26.x), Tailscale (100.64-127.x),
    // a forwarded port or a tunnel too (a bug report, 2026-12-18), so only addresses that can't be a room are refused.
    static bool PrivateAddress(IPAddress a)
    {
        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (a.Equals(IPAddress.Any) || a.Equals(IPAddress.IPv6Any) || a.Equals(IPAddress.Broadcast) || a.IsIPv6Multicast) return false;
        byte[] b = a.GetAddressBytes();
        return !(b.Length == 4 && b[0] >= 224);
    }
    static bool TrackerOrigin(string origin)
    {
        if (origin == null) return false;
        origin = origin.Trim().ToLowerInvariant();
        return origin == "https://tracker.ootrr" || origin == "https://br00ty.github.io"
            || origin == "http://localhost" || origin.StartsWith("http://localhost:") || origin == "http://127.0.0.1" || origin.StartsWith("http://127.0.0.1:");
    }
    static string HeaderOf(string request, string name)
    {
        foreach (string line in request.Split(new string[] { "\r\n" }, StringSplitOptions.None))
        {
            int i = line.IndexOf(':');
            if (i > 0 && string.Equals(line.Substring(0, i).Trim(), name, StringComparison.OrdinalIgnoreCase)) return line.Substring(i + 1).Trim();
        }
        return null;
    }
    static void Pipe(Stream from, Stream to)
    {
        byte[] b = new byte[65536];
        try { int n; while ((n = from.Read(b, 0, b.Length)) > 0) to.Write(b, 0, n); } catch { }
    }
    static void Relay(TcpClient client, NetworkStream stream, string request, byte[] buffer, int length, string query)
    {
        string to = null;
        foreach (string kv in query.Split('&')) if (kv.StartsWith("to=")) to = Uri.UnescapeDataString(kv.Substring(3));
        int colon = to == null ? -1 : to.LastIndexOf(':');
        int port = 0;
        if (colon <= 0 || !int.TryParse(to.Substring(colon + 1), out port) || port < 1 || port > 65535) { Respond(stream, "400 Bad Request", null, null, null); return; }
        string host = to.Substring(0, colon).Trim('[', ']');
        if (!TrackerOrigin(HeaderOf(request, "Origin")) || !string.Equals(HeaderOf(request, "Upgrade"), "websocket", StringComparison.OrdinalIgnoreCase)) { Respond(stream, "403 Forbidden", null, null, null); return; }
        IPAddress target = null;
        try
        {
            IPAddress ip;
            IPAddress[] all = IPAddress.TryParse(host, out ip) ? new IPAddress[] { ip } : Dns.GetHostAddresses(host);
            foreach (IPAddress a in all) if (PrivateAddress(a) && (target == null || a.AddressFamily == AddressFamily.InterNetwork)) target = a;
        }
        catch { }
        if (target == null) { Respond(stream, "403 Forbidden", null, null, null); return; }
        TcpClient room = new TcpClient(target.AddressFamily);
        try { room.Connect(target, port); }
        catch { room.Close(); Respond(stream, "502 Bad Gateway", null, null, null); return; }
        using (room)
        {
            // the page's handshake, asked of the room at its own path and Host
            int end = request.IndexOf("\r\n\r\n") + 4;
            string[] lines = request.Substring(0, end).Split(new string[] { "\r\n" }, StringSplitOptions.None);
            StringBuilder head = new StringBuilder("GET / HTTP/1.1\r\n");
            for (int i = 1; i < lines.Length; i++)
            {
                if (lines[i].Length == 0) continue;
                if (lines[i].StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) head.Append("Host: ").Append(to).Append("\r\n");
                else head.Append(lines[i]).Append("\r\n");
            }
            head.Append("\r\n");
            NetworkStream roomStream = room.GetStream();
            byte[] h = Encoding.ASCII.GetBytes(head.ToString());
            roomStream.Write(h, 0, h.Length);
            if (length > end) roomStream.Write(buffer, end, length - end);
            client.ReceiveTimeout = 0; client.SendTimeout = 0;
            Thread up = new Thread(delegate () { Pipe(stream, roomStream); try { room.Client.Shutdown(SocketShutdown.Send); } catch { } });
            up.IsBackground = true;
            up.Start();
            Pipe(roomStream, stream);
            try { client.Client.Shutdown(SocketShutdown.Send); } catch { }
            up.Join(2000);
        }
    }

    static void Handle(TcpClient client)
    {
        using (client)
        {
            client.ReceiveTimeout = 3000; client.SendTimeout = 3000;
            NetworkStream stream = client.GetStream();
            byte[] buffer = new byte[8192];
            int length = 0;
            while (length < buffer.Length)
            {
                int n = stream.Read(buffer, length, buffer.Length - length);
                if (n <= 0) break;
                length += n;
                if (Encoding.ASCII.GetString(buffer, 0, length).Contains("\r\n\r\n")) break;
            }
            string request = Encoding.ASCII.GetString(buffer, 0, length);
            string[] first = request.Split(new string[] { "\r\n" }, StringSplitOptions.None)[0].Split(' ');
            if (first.Length < 2) return;
            string method = first[0], path = first[1].Split('?')[0];
            if (method == "OPTIONS") { Respond(stream, "204 No Content", null, null, null); return; }
            if (method != "GET") { Respond(stream, "405 Method Not Allowed", null, null, null); return; }
            if (path == "/ap") { int q = first[1].IndexOf('?'); Relay(client, stream, request, buffer, length, q < 0 ? "" : first[1].Substring(q + 1)); return; }
            if (path == "/state")
            {
                lock (typeof(OotrrLive))
                {
                    // one memory read per quarter second, however many tabs ask
                    if (lastJson == null || (DateTime.UtcNow - lastRead).TotalMilliseconds > 250)
                    {
                        try { lastJson = Snapshot(); }
                        catch (Exception e) { Close(); lastJson = "{\"ok\":false,\"why\":" + Str("Couldn't read the game: " + e.Message) + "}"; }
                        lastRead = DateTime.UtcNow;
                    }
                    Respond(stream, "200 OK", "application/json", Encoding.UTF8.GetBytes(lastJson), null);
                }
            }
            else if (path == "/save")
            {
                FileInfo f;
                lock (typeof(OotrrLive)) { f = NewestSave(); }
                byte[] data = null;
                if (f != null) { try { using (FileStream fs = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { data = new byte[fs.Length]; int at = 0; while (at < data.Length) { int n = fs.Read(data, at, data.Length - at); if (n <= 0) break; at += n; } } } catch { data = null; } }
                if (data == null) Respond(stream, "404 Not Found", null, null, null);
                else Respond(stream, "200 OK", "application/octet-stream", data, "X-Save-Slot: " + f.Directory.Name + "\r\n");
            }
            else if (path == "/modseed")
            {
                // the seed file found in the Longshot mod (text), for the tracker to load
                FileInfo f;
                lock (typeof(OotrrLive)) { f = ModSeed(); }
                byte[] data = null;
                if (f != null) { try { data = File.ReadAllBytes(f.FullName); } catch { data = null; } }
                if (data == null) Respond(stream, "404 Not Found", null, null, null);
                else Respond(stream, "200 OK", "application/json; charset=utf-8", data, null);
            }
            else if (path == "/modtext" || path == "/zsdic")
            {
                // only these two files: the mod's message archive and the game's dictionaries
                string p;
                byte[] data;
                lock (typeof(OotrrLive)) { p = path == "/modtext" ? ModText() : ZsDic(); data = p != null || path == "/modtext" ? ReadAll(p) : NupZsDic(); }
                if (data == null) Respond(stream, "404 Not Found", null, null, null);
                else Respond(stream, "200 OK", "application/octet-stream", data, null);
            }
            else if (path == "/") Respond(stream, "200 OK", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("OOTRR Tracker live helper is running. The tracker page reads /state, /save and /modseed, and joins Archipelago rooms on your network through /ap."), null);
            else Respond(stream, "404 Not Found", null, null, null);
        }
    }

    // ---------- research: where the game keeps Link's position (run with OOTRR_PROBE set) ----------
    // Scans the GameDataMgr's first 4 KB for type tables shaped like the Bool one (count u32 at +0,
    // entries u64 at +8, table u64 at +16, size u32 at +28), notes which hold Player_Pos_For_Map and its
    // neighbours, then samples the small tables once a second while the player moves. Reads only.
    static string Hex(byte[] b) { if (b == null) return "null"; StringBuilder sb = new StringBuilder("\""); foreach (byte x in b) sb.Append(x.ToString("x2")); return sb.Append('"').ToString(); }
    public static void Probe(string outDir, int seconds)
    {
        Directory.CreateDirectory(outDir);
        uint[] wanted = { 0x960AD56AU, 0xA4AEE8CDU, 0x1D6189DAU, 0xD4B395C7U, 0xCEA220D3U };   // Player_Pos/Rot_For_Map, Sequence_CurrentBanc, Horse_Pos_For_Map, Sequence_IsChildhood
        string why = null;
        for (int i = 0; i < 20; i++) { nextScan = DateTime.MinValue; why = Attach(); if (why == null) break; Console.WriteLine("Waiting for the game: " + why); Thread.Sleep(1000); }
        if (why != null) { File.WriteAllText(Path.Combine(outDir, "probe.json"), "{\"ok\":false,\"why\":" + Str(why) + "}"); return; }
        ulong holder = U64(slot), manager = holder != 0 ? U64(holder) : 0;
        byte[] head = manager != 0 ? Read(manager, 0x1000) : null;
        StringBuilder js = new StringBuilder();
        js.Append("{\"ok\":true,\"game\":").Append(Str(game)).Append(",\"base\":").Append(baseAddr).Append(",\"slot\":").Append(slot).Append(",\"manager\":").Append(manager).Append(",\"head\":").Append(Hex(head)).Append(",\"tables\":[");
        List<ulong[]> small = new List<ulong[]>();   // [offset, entries, count]
        bool firstT = true;
        if (head != null)
        {
            for (int o = 0; o + 32 <= head.Length; o += 8)
            {
                uint count = BitConverter.ToUInt32(head, o), size = BitConverter.ToUInt32(head, o + 28);
                ulong entries = BitConverter.ToUInt64(head, o + 8), table = BitConverter.ToUInt64(head, o + 16);
                if (count == 0 || count > MAX_ITEMS || size == 0 || size > MAX_ITEMS || entries == 0 || table == 0 || (entries & 3) != 0 || (table & 3) != 0 || entries >= (1UL << 48) || table >= (1UL << 48)) continue;
                byte[] raw = Read(table, (int)(size * 8));
                if (raw == null) continue;
                StringBuilder found = new StringBuilder();
                foreach (uint w in wanted) { long ix = BoolSlot(raw, size, w); if (ix >= 0 && ix < count) { if (found.Length > 0) found.Append(','); found.Append("\"").Append(w.ToString("X8")).Append("\":").Append(ix); } }
                if (!firstT) js.Append(','); firstT = false;
                js.Append("{\"o\":").Append(o).Append(",\"count\":").Append(count).Append(",\"size\":").Append(size).Append(",\"entries\":").Append(entries).Append(",\"table\":").Append(table).Append(",\"found\":{").Append(found).Append("}}");
                if (count <= 400) small.Add(new ulong[] { (ulong)o, entries, count });
            }
        }
        js.Append("],\"samples\":[");
        string saveSig = "";
        for (int t = 0; t < seconds; t++)
        {
            if (t > 0) js.Append(',');
            js.Append("{\"t\":").Append(t).Append(",\"dumps\":{");
            bool firstD = true;
            foreach (ulong[] sm in small)
            {
                byte[] d = Read(sm[1], (int)Math.Min(sm[2] * 64, 32768));
                if (!firstD) js.Append(','); firstD = false;
                js.Append("\"").Append(sm[0]).Append("\":").Append(Hex(d));
            }
            js.Append("}");
            FileInfo f = NewestSave();
            string sig = f != null ? f.LastWriteTimeUtc.Ticks + ":" + f.Length : "";
            if (f != null && sig != saveSig) { saveSig = sig; string name = "save-" + t + ".sav"; try { File.Copy(f.FullName, Path.Combine(outDir, name), true); js.Append(",\"save\":").Append(Str(name)); } catch { } }
            js.Append("}");
            Console.WriteLine("Sample " + (t + 1) + " of " + seconds + ": keep moving Link around (stairs, other floors)" + (t == seconds / 2 ? ", and save the game once now" : ""));
            Thread.Sleep(1000);
        }
        js.Append("]}");
        File.WriteAllText(Path.Combine(outDir, "probe.json"), js.ToString());
        Console.WriteLine("Done: " + Path.Combine(outDir, "probe.json"));
    }

    public static void Run(int port)
    {
        TcpListener listener = new TcpListener(IPAddress.Loopback, port);
        try { listener.Start(); }
        catch (SocketException) { Console.WriteLine("Port " + port + " is busy: is the helper already running in another window?"); return; }
        Console.WriteLine("OOTRR Tracker live helper: http://127.0.0.1:" + port + "/");
        Console.WriteLine("Leave this window open while you play; the tracker connects by itself. Close it to stop.");
        while (true)
        {
            TcpClient client = listener.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(delegate (object c) { try { Handle((TcpClient)c); } catch { } }, client);
        }
    }
}
'@
}

if ($env:OOTRR_PROBE) {
    # research mode: samples where the game keeps Link's position, into %LOCALAPPDATA%\ootrr\tracker-probe
    $out = Join-Path $env:LOCALAPPDATA 'ootrr\tracker-probe'
    [OotrrLive]::Probe($out, [int]$env:OOTRR_PROBE)
    Write-Host "Finished. Tell Claude it's done; you can close this window."
} else {
    [OotrrLive]::Run(47811)
}
