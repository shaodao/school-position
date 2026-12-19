// 班级座位表 · 桌面启动器
// 把整个网页端（index.html + assets + src + vendor + samples）打包进一个 exe，
// 双击后自己起一个只监听 127.0.0.1 的小服务，再用系统默认浏览器打开。
//
// 为什么不直接双击 index.html：file:// 下浏览器会拦掉「选择文件夹 / 另存为 / 打开文件」，
// 也就是座位表最需要的那几个功能；走 http://127.0.0.1 之后它们全都可用。
//
// 编译方式见 tools/build_exe.ps1（用系统自带的 csc.exe，不需要装任何 SDK）。

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace SeatTable
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            bool noUi = false;
            bool noOpen = false;
            foreach (string a in args)
            {
                if (a == "--no-ui") noUi = true;        // 只起服务，不建托盘图标（调试用）
                if (a == "--no-open") noOpen = true;    // 不自动打开浏览器（调试用）
                if (a == "--port" && Array.IndexOf(args, a) < args.Length - 1)
                {
                    int p;
                    if (int.TryParse(args[Array.IndexOf(args, a) + 1], out p)) StartPort = p;
                }
            }

            // 已经有一个实例在跑：直接把浏览器指过去，然后退出
            int alive = Probe();
            if (alive > 0)
            {
                if (!noOpen) Open(alive);
                return;
            }

            Site site = Site.Load();
            HttpServer server = new HttpServer(site);
            if (!server.Start(StartPort))
            {
                MessageBox.Show("端口被占用了，没法启动本地服务。\n请关掉其它占着 8787–8798 的程序再试。",
                    "班级座位表", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            if (!noOpen) Open(server.Port);

            if (noUi)
            {
                // 调试模式：没有托盘计时器，就自己盯一下「退出程序」的请求
                Thread w = new Thread(delegate()
                {
                    while (!HttpServer.QuitRequested) Thread.Sleep(300);
                    Environment.Exit(0);
                });
                w.IsBackground = true;
                w.Start();
                Thread.Sleep(Timeout.Infinite);
                return;
            }
            Application.Run(new TrayApp(server));
        }

        public static int StartPort = 8787;

        public static void Open(int port)
        {
            try
            {
                Process.Start(new ProcessStartInfo("http://127.0.0.1:" + port + "/index.html")
                {
                    UseShellExecute = true
                });
            }
            catch (Exception)
            {
                Clipboard.SetText("http://127.0.0.1:" + port + "/index.html");
                MessageBox.Show("没能自动打开浏览器。地址已复制到剪贴板，粘贴到浏览器里就能用。",
                    "班级座位表", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        /// <summary>探测有没有本程序已经在跑（起始端口起算的 12 个），返回端口，没有就 0。</summary>
        static int Probe()
        {
            for (int p = StartPort; p < StartPort + 12; p++)
            {
                try
                {
                    using (TcpClient c = new TcpClient())
                    {
                        c.ReceiveTimeout = 300;
                        IAsyncResult ar = c.BeginConnect(IPAddress.Loopback, p, null, null);
                        if (!ar.AsyncWaitHandle.WaitOne(300)) continue;
                        c.EndConnect(ar);
                        using (NetworkStream s = c.GetStream())
                        using (StreamWriter w = new StreamWriter(s, Encoding.ASCII))
                        {
                            w.Write("GET /__seat_ping HTTP/1.0\r\n\r\n");
                            w.Flush();
                            using (StreamReader r = new StreamReader(s, Encoding.ASCII))
                            {
                                if (r.ReadLine() != null && r.ReadLine() != null && r.ReadLine() != null)
                                {
                                    string body = r.ReadToEnd();
                                    if (body.IndexOf("seat-app", StringComparison.Ordinal) >= 0) return p;
                                }
                            }
                        }
                    }
                }
                catch (Exception) { }
            }
            return 0;
        }
    }

    /// <summary>托盘图标：打开 / 复制地址 / 退出。</summary>
    sealed class TrayApp : ApplicationContext
    {
        readonly NotifyIcon tray;
        readonly HttpServer server;

        public TrayApp(HttpServer server)
        {
            this.server = server;

            tray = new NotifyIcon();
            tray.Icon = Site.AppIcon();
            tray.Text = "班级座位表（在浏览器里显示）";
            tray.Visible = true;
            tray.DoubleClick += delegate { Program.Open(server.Port); };

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("打开座位表", null, delegate { Program.Open(server.Port); });
            menu.Items.Add("复制地址", null, delegate
            {
                Clipboard.SetText("http://127.0.0.1:" + server.Port + "/index.html");
                tray.ShowBalloonTip(1500, "班级座位表", "地址已复制到剪贴板。", ToolTipIcon.Info);
            });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;

            tray.ShowBalloonTip(2000, "班级座位表已启动",
                "浏览器里已经打开了座位表。托盘图标上可以「打开 / 复制地址 / 退出」。", ToolTipIcon.Info);

            // 网页端「更多 → 退出程序」会打 /__seat_quit，这里轮询一下就真的退出
            System.Windows.Forms.Timer watch = new System.Windows.Forms.Timer();
            watch.Interval = 500;
            watch.Tick += delegate
            {
                if (HttpServer.QuitRequested)
                {
                    watch.Stop();
                    Quit();
                }
            };
            watch.Start();
        }

        void Quit()
        {
            server.Stop();
            tray.Visible = false;
            tray.Dispose();
            ExitThread();
        }
    }

    /// <summary>把 exe 里打包的 zip 读进内存，按路径查字节。</summary>
    sealed class Site
    {
        readonly Dictionary<string, byte[]> files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

        public static Site Load()
        {
            Site s = new Site();
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream z = asm.GetManifestResourceStream("site.zip"))
            {
                if (z == null) throw new Exception("exe 里没有找到打包的站点资源 site.zip");
                using (ZipArchive a = new ZipArchive(z, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry e in a.Entries)
                    {
                        if (e.FullName.EndsWith("/", StringComparison.Ordinal)) continue;
                        using (Stream es = e.Open())
                        using (MemoryStream ms = new MemoryStream())
                        {
                            es.CopyTo(ms);
                            s.files[Normalize(e.FullName)] = ms.ToArray();
                        }
                    }
                }
            }
            return s;
        }

        public static Icon AppIcon()
        {
            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"))
                {
                    if (s != null) return new Icon(s);
                }
            }
            catch (Exception) { }
            return SystemIcons.Application;
        }

        public static string Normalize(string path)
        {
            string p = (path ?? "").Replace('\\', '/').Trim();
            if (p.Length == 0 || p == "/") return "/index.html";
            if (!p.StartsWith("/", StringComparison.Ordinal)) p = "/" + p;
            return p;
        }

        public byte[] Find(string path)
        {
            byte[] b;
            if (files.TryGetValue(path, out b)) return b;
            return null;
        }

        public static string ContentType(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".ico": return "image/x-icon";
                case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                case ".txt": case ".md": return "text/plain; charset=utf-8";
                default: return "application/octet-stream";
            }
        }
    }

    /// <summary>极简只读 HTTP 服务（只用 TcpListener，不需要管理员权限、不占 URL ACL）。</summary>
    sealed class HttpServer
    {
        readonly Site site;
        TcpListener listener;
        Thread loop;
        volatile bool running;

        public int Port = 0;

        /// <summary>网页端点了「退出程序」时置为 true，托盘里的计时器看到就退出。</summary>
        public static volatile bool QuitRequested = false;

        public HttpServer(Site site) { this.site = site; }

        public bool Start(int startPort)
        {
            for (int p = startPort; p < startPort + 12; p++)
            {
                try
                {
                    TcpListener l = new TcpListener(IPAddress.Loopback, p);
                    l.Start();
                    listener = l;
                    Port = p;
                    break;
                }
                catch (Exception) { }
            }
            if (listener == null) return false;

            running = true;
            loop = new Thread(Loop);
            loop.IsBackground = true;
            loop.Start();
            return true;
        }

        public void Stop()
        {
            running = false;
            try { if (listener != null) listener.Stop(); } catch (Exception) { }
        }

        void Loop()
        {
            while (running)
            {
                TcpClient client = null;
                try { client = listener.AcceptTcpClient(); }
                catch (Exception) { if (!running) return; continue; }

                Thread t = new Thread(delegate()
                {
                    try { Serve(client); }
                    catch (Exception) { }
                    finally { try { client.Close(); } catch (Exception) { } }
                });
                t.IsBackground = true;
                t.Start();
            }
        }

        void Serve(TcpClient client)
        {
            client.ReceiveTimeout = 2000;
            using (NetworkStream s = client.GetStream())
            {
                s.ReadTimeout = 2000;
                byte[] buf = new byte[4096];
                int n = s.Read(buf, 0, buf.Length);
                if (n <= 0) return;

                string head = Encoding.ASCII.GetString(buf, 0, n);
                string[] first = head.Split(' ');
                string method = first.Length > 0 ? first[0].ToUpperInvariant() : "GET";
                string target = first.Length > 1 ? first[1] : "/";

                int q = target.IndexOf('?');
                if (q >= 0) target = target.Substring(0, q);
                target = Uri.UnescapeDataString(target);
                target = Site.Normalize(target);

                if (target == "/__seat_quit")
                {
                    WriteText(s, "bye");
                    HttpServer.QuitRequested = true;
                    return;
                }
                if (target == "/__seat_ping")
                {
                    WriteText(s, "seat-app");
                    return;
                }
                if (target == "/favicon.ico")
                {
                    byte[] ico = site.Find("/favicon.ico");
                    if (ico != null) { WriteBytes(s, ico, "image/x-icon"); return; }
                    using (Stream ic = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"))
                    {
                        if (ic != null)
                        {
                            MemoryStream ms = new MemoryStream();
                            ic.CopyTo(ms);
                            WriteBytes(s, ms.ToArray(), "image/x-icon");
                            return;
                        }
                    }
                }

                byte[] body = site.Find(target);
                if (body == null)
                {
                    WriteText(s, "<!doctype html><meta charset=utf-8><h1>404</h1><p>没有这个文件：" + target + "</p>", 404);
                    return;
                }
                WriteBytes(s, body, Site.ContentType(target), method == "HEAD");
            }
        }

        static void WriteText(NetworkStream s, string text, int code = 200)
        {
            string status = code == 200 ? "200 OK" : (code == 404 ? "404 Not Found" : "200 OK");
            WriteBytes(s, Encoding.UTF8.GetBytes(text), "text/plain; charset=utf-8", false, status);
        }

        static void WriteBytes(NetworkStream s, byte[] body, string type, bool headOnly = false, string status = "200 OK")
        {
            StringBuilder h = new StringBuilder();
            h.Append("HTTP/1.1 ").Append(status).Append("\r\n");
            h.Append("Content-Type: ").Append(type).Append("\r\n");
            h.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            h.Append("Cache-Control: no-cache\r\n");
            h.Append("Connection: close\r\n\r\n");
            byte[] hb = Encoding.ASCII.GetBytes(h.ToString());
            s.Write(hb, 0, hb.Length);
            if (!headOnly) s.Write(body, 0, body.Length);
            s.Flush();
        }
    }
}
