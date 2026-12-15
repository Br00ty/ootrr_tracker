// The broadcast view's window, and NDI: the view sent over the network with a see-through background.
//
// The tracker's Broadcast view button opens a pop-up (window.open, named "ootrr-broadcast..."); the app shows it in
// this window instead of WebView2's own, so it can capture it. With NDI on (the view's NDI button), the app captures
// the view about 15 times a second with the page's background left see-through (Chromium's DevTools
// Page.captureScreenshot, as Puppeteer's omitBackground does) and sends it as an NDI source named
// "OOTRR Tracker" (or "OOTRR Tracker Nightly"). OBS on this PC or another PC on the network shows it with the
// DistroAV plugin's NDI Source, transparent where the view is, with no chroma key. EmoTracker does the same.
//
// NDI needs the NDI runtime (from NDI Tools, ndi.video). The app doesn't carry it: it loads the runtime the
// installer put on the PC (NDI_RUNTIME_DIR_V6 or _V5), and says where to get it when it's missing.
// NDI® is a registered trademark of Vizrt NDI AB.

using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OotrrTracker
{
    sealed class BroadcastForm : Form
    {
        public readonly WebView2 View = new WebView2();
        readonly string ndiName;
        NdiSender ndi;

        public BroadcastForm(string windowName, int width, int height)
        {
            ndiName = windowName != null && windowName.EndsWith("-nightly", StringComparison.Ordinal) ? "OOTRR Tracker Nightly" : "OOTRR Tracker";
            Text = "OOTRR Broadcast View";  // OBS's window capture lists it by this name (the user, 2026-12-12)
            BackColor = Color.FromArgb(0x0c, 0x0b, 0x08);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            ClientSize = new Size(width > 0 ? width : 430, height > 0 ? height : 760);
            StartPosition = FormStartPosition.WindowsDefaultLocation;
            View.Dock = DockStyle.Fill;
            View.DefaultBackgroundColor = BackColor;
            Controls.Add(View);
            FormClosed += (s, e) => StopNdi();
        }

        // after the WebView2 is up (called by MainForm once window.open has this window)
        public void Hook()
        {
            CoreWebView2 core = View.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.WindowCloseRequested += (s, e) => Close();
        }

        public bool NdiOn { get { return ndi != null; } }

        // the page says when the view changed ("ndi:frame"): only then is a new frame captured (and every 2 s, for
        // anything that changes on its own); between captures the last frame is sent again, which needs no GPU work
        volatile bool dirty = true;
        public void MarkDirty() { dirty = true; }

        // "missing": no NDI runtime on this PC; "failed": it's there but wouldn't start; null: sending
        public async Task<string> StartNdi()
        {
            if (ndi != null) return null;
            string err = NdiSender.Load();
            if (err != null) return err;
            NdiSender s = NdiSender.Create(ndiName);
            if (s == null) return "failed";
            ndi = s;
            // the page's own background see-through (the view's CSS leaves everything outside the panel unpainted)
            try { await View.CoreWebView2.CallDevToolsProtocolMethodAsync("Emulation.setDefaultBackgroundColorOverride", "{\"color\":{\"r\":0,\"g\":0,\"b\":0,\"a\":0}}"); } catch { }
            Pump(s);
            return null;
        }

        public void StopNdi()
        {
            ndi = null;   // the capture loop sees this, stops and closes its sender
            if (!IsDisposed && View.CoreWebView2 != null)
                try { var _ = View.CoreWebView2.CallDevToolsProtocolMethodAsync("Emulation.setDefaultBackgroundColorOverride", "{}"); } catch { }
        }

        // capture and send, about 15 frames a second; an unchanged picture is sent again without decoding it again
        async void Pump(NdiSender s)
        {
            string last = null;
            NdiFrame frame = null;
            int lastCapture = 0;
            try
            {
                while (ndi == s && !IsDisposed)
                {
                    int t0 = Environment.TickCount;
                    if (dirty || frame == null || t0 - lastCapture > 2000)
                    {
                        dirty = false;
                        lastCapture = t0;
                        string json = await View.CoreWebView2.CallDevToolsProtocolMethodAsync("Page.captureScreenshot", "{\"format\":\"png\",\"fromSurface\":true}");
                        string b64 = PngData(json);
                        if (b64 != null && b64 != last)
                        {
                            last = b64;
                            frame = await Task.Run(() => NdiFrame.FromPng(b64));
                        }
                    }
                    if (frame != null && ndi == s) { NdiFrame f = frame; await Task.Run(() => s.Send(f, 15)); }
                    int wait = 66 - (Environment.TickCount - t0);
                    await Task.Delay(wait > 5 ? wait : 5);
                }
            }
            catch { }
            finally
            {
                if (ndi == s) ndi = null;
                s.Dispose();
            }
        }

        // {"data":"<base64 png>"}
        static string PngData(string json)
        {
            if (json == null) return null;
            int i = json.IndexOf("\"data\":\"", StringComparison.Ordinal);
            if (i < 0) return null;
            i += 8;
            int j = json.IndexOf('"', i);
            return j < 0 ? null : json.Substring(i, j - i).Replace("\\/", "/");
        }
    }

    // one picture: 32-bit BGRA rows, straight (not premultiplied) alpha, as NDI takes it
    sealed class NdiFrame
    {
        public int Width, Height;
        public byte[] Pixels;

        public static NdiFrame FromPng(string b64)
        {
            using (MemoryStream ms = new MemoryStream(Convert.FromBase64String(b64)))
            using (Bitmap src = new Bitmap(ms))
            using (Bitmap bmp = src.Clone(new Rectangle(0, 0, src.Width, src.Height), PixelFormat.Format32bppArgb))
            {
                BitmapData d = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    // Format32bppArgb sits in memory as B, G, R, A: NDI's BGRA
                    NdiFrame f = new NdiFrame { Width = bmp.Width, Height = bmp.Height, Pixels = new byte[bmp.Width * 4 * bmp.Height] };
                    for (int y = 0; y < bmp.Height; y++)
                        Marshal.Copy(IntPtr.Add(d.Scan0, y * d.Stride), f.Pixels, y * bmp.Width * 4, bmp.Width * 4);
                    return f;
                }
                finally { bmp.UnlockBits(d); }
            }
        }
    }

    // The NDI runtime's C API (Processing.NDI.Lib.x64.dll), just what sending video needs.
    sealed class NdiSender : IDisposable
    {
        const string Dll = "Processing.NDI.Lib.x64.dll";
        static bool loaded, ready;

        [StructLayout(LayoutKind.Sequential)]
        struct SendCreate
        {
            public IntPtr name;     // const char*, UTF-8
            public IntPtr groups;   // null: the default group
            [MarshalAs(UnmanagedType.U1)] public bool clockVideo;
            [MarshalAs(UnmanagedType.U1)] public bool clockAudio;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct VideoFrame
        {
            public int xres, yres, fourCC, frameRateN, frameRateD;
            public float aspect;        // 0: square pixels
            public int frameFormat;     // 1: progressive
            public long timecode;       // long.MaxValue: the runtime makes one up
            public IntPtr data;
            public int lineStride;
            public IntPtr metadata;
            public long timestamp;
        }

        [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryW(string path);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.U1)] static extern bool NDIlib_initialize();
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr NDIlib_send_create(ref SendCreate create);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void NDIlib_send_destroy(IntPtr send);
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void NDIlib_send_send_video_v2(IntPtr send, ref VideoFrame frame);

        const int FourCC_BGRA = 'B' | ('G' << 8) | ('R' << 16) | ('A' << 24);

        IntPtr handle, name;
        readonly object gate = new object();

        // null when the runtime is loaded and started; "missing" or "failed" otherwise
        public static string Load()
        {
            if (ready) return null;
            if (!loaded)
            {
                foreach (string v in new[] { "NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5" })
                    foreach (EnvironmentVariableTarget t in new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.Machine })
                    {
                        if (loaded) break;
                        string dir = null;
                        try { dir = Environment.GetEnvironmentVariable(v, t); } catch { }
                        if (string.IsNullOrEmpty(dir)) continue;
                        string p = Path.Combine(dir.Trim().Trim('"'), Dll);
                        if (File.Exists(p) && LoadLibraryW(p) != IntPtr.Zero) loaded = true;
                    }
                if (!loaded) return "missing";
            }
            try { ready = NDIlib_initialize(); } catch { return "failed"; }
            return ready ? null : "failed";
        }

        public static NdiSender Create(string ndiName)
        {
            NdiSender s = new NdiSender();
            byte[] b = System.Text.Encoding.UTF8.GetBytes(ndiName + "\0");
            s.name = Marshal.AllocHGlobal(b.Length);
            Marshal.Copy(b, 0, s.name, b.Length);
            SendCreate c = new SendCreate { name = s.name, groups = IntPtr.Zero, clockVideo = false, clockAudio = false };
            try { s.handle = NDIlib_send_create(ref c); } catch { }
            if (s.handle == IntPtr.Zero) { s.Dispose(); return null; }
            return s;
        }

        public void Send(NdiFrame f, int fps)
        {
            lock (gate)
            {
                if (handle == IntPtr.Zero) return;
                GCHandle pin = GCHandle.Alloc(f.Pixels, GCHandleType.Pinned);
                try
                {
                    VideoFrame v = new VideoFrame
                    {
                        xres = f.Width, yres = f.Height, fourCC = FourCC_BGRA, frameRateN = fps, frameRateD = 1,
                        aspect = 0, frameFormat = 1, timecode = long.MaxValue, data = pin.AddrOfPinnedObject(),
                        lineStride = f.Width * 4, metadata = IntPtr.Zero, timestamp = 0
                    };
                    NDIlib_send_send_video_v2(handle, ref v);
                }
                finally { pin.Free(); }
            }
        }

        public void Dispose()
        {
            lock (gate)
            {
                if (handle != IntPtr.Zero) { try { NDIlib_send_destroy(handle); } catch { } handle = IntPtr.Zero; }
                if (name != IntPtr.Zero) { Marshal.FreeHGlobal(name); name = IntPtr.Zero; }
            }
        }
    }
}
