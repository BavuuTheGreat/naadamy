// Наадамын эрх (the Naadam pass): 14 900 ₮ once, for this player. It opens story chapters from the 2nd on.
// Bought with Wire on the server (server/wire-pay.js): POST /api/pay/wire/start gives Wire's payment page, which opens in
// the browser; GET /api/pay/status says whether the pass is paid. The answer is kept in the save (V.pass) for offline play.
// Only outside the App Store and Google Play: their rules want their own in-app purchase there (not built yet).
using System;
using System.Collections;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

public sealed partial class Game
{
    public const string PASS_PRICE = "14 900₮";
    public bool HasPass => V != null && V.pass;
    static bool PassSoldHere => Application.platform != RuntimePlatform.IPhonePlayer && Application.platform != RuntimePlatform.Android;

    /** The pass screen, behind the grown-ups' PIN. */
    public void OpenPass() => Open(new ParentGate(() => Open(new PassModal())));

    string PayUrl(string path)
    {
        string s = (Family.ServerOf(this, V) ?? "").Trim().TrimEnd('/'); if (s == "") return null;
        if (!s.StartsWith("http")) s = Family.Scheme(s) + s; return s + path;
    }
    /** Asks the server about the pass; done gets the server's answer, or { ok: false, reason: "offline" }. */
    IEnumerator PayCall(string path, string method, Action<J> done)
    {
        string url = PayUrl(path); if (url == null || V == null) { done(J.Parse("{\"ok\":false,\"reason\":\"no-server\"}")); yield break; }
        using (var r = new UnityWebRequest(url, method) { downloadHandler = new DownloadHandlerBuffer(), timeout = 20 })
        {
            if (method == "POST") r.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes("{}"));
            r.SetRequestHeader("x-player", V.id); r.SetRequestHeader("x-ticket", V.ticket);
            yield return r.SendWebRequest();
            string text = r.downloadHandler != null ? r.downloadHandler.text : ""; J a = null;
            if (!string.IsNullOrEmpty(text) && text.TrimStart().StartsWith("{")) { try { a = J.Parse(text); } catch (Exception) { a = null; } }
            done(a != null && a.IsObject ? a : J.Parse("{\"ok\":false,\"reason\":\"offline\"}"));
        }
    }
    /** Brings V.pass up to date with the server (it never takes a pass away offline). */
    public IEnumerator RefreshPass(Action<bool> done = null)
    {
        var me = V; bool paid = false;
        yield return PayCall("/api/pay/status", "GET", a => paid = a["ok"].B && a["paid"].B);
        if (paid && me == V && !V.pass) { V.pass = true; V.Save(); Sfx.Chime(); Toast(Loc.L("Наадамын эрх нээгдлээ!", "The Naadam pass is open!")); }
        done?.Invoke(V != null && V.pass);
    }

    sealed class PassModal : Modal
    {
        string state = "", url; // state: "" | "busy" | "waiting" (Wire's page is open) | "error"; url: Wire's page, once the server made it
        bool closed; float nextCheck;
        public override void Closed(Game g) => closed = true;
        public override void Tick(Game g, float dt)
        {
            // while Wire's page is open, look every 5 s whether it was paid (the webhook reaches the server first)
            if (state != "waiting" || g.HasPass || Time.realtimeSinceStartup < nextCheck) return;
            nextCheck = Time.realtimeSinceStartup + 5; g.StartCoroutine(g.RefreshPass());
        }
        public override void Draw(Game g)
        {
            g.Title(Loc.L("Наадамын эрх", "Naadam pass"));
            if (g.HasPass)
            {
                g.Text("<b>" + Loc.L("Танд Наадамын эрх байна. Баярлалаа!", "You have the Naadam pass. Thank you!") + "</b>");
                g.Small(Loc.L("Түүхийн аяллын 2-р бүлгээс цааш бүх бүлэг нээлттэй.", "Every story chapter from the 2nd on is open."));
                if (g.Btn(Loc.L("Хаах", "Close"), true, 44)) g.Later(g.Close);
                return;
            }
            g.Text(Loc.L($"Нэг удаа {PASS_PRICE}. Түүхийн аяллын 2-р бүлгээс цаашхи бүх бүлгийг нээнэ.", $"{PASS_PRICE}, once. Opens every story chapter from the 2nd on."));
            g.Small(Loc.L("Нутаг, бүх хичээл, Басар, Дурсамжийн ном, 21 аймаг, 1-р бүлэг үнэгүй хэвээр.", "Nutag, every lesson, Basar, the memory book, all 21 provinces and chapter 1 stay free."));
            if (!PassSoldHere)
            {
                g.Small(Loc.L("Энэ төхөөрөмж дээр одоогоор худалдаалагдахгүй.", "Not sold on this device yet."));
                if (g.Btn(Loc.L("Шалгах", "Check"), false, 40)) g.StartCoroutine(g.RefreshPass());
                return;
            }
            if (state == "waiting") g.Small(Loc.L("Төлбөрийн хуудас нээгдлээ. QR кодоо уншуулах эсвэл банкны аппаараа төлнө үү. Төлсний дараа энд автоматаар нээгдэнэ.", "The payment page is open. Scan its QR code or pay in your bank app. The pass opens here by itself once paid."));
            if (state == "error") g.Small(Loc.L("Төлбөрийн хуудас бэлдэж чадсангүй. Интернэтээ шалгаад дахин оролдоно уу.", "Couldn't get the payment page ready. Check the internet and try again."));
            if (url == null)
            {
                if (g.Btn(state == "busy" ? "…" : Loc.L($"{PASS_PRICE} төлөх", $"Pay {PASS_PRICE}"), true, 48, state != "busy")) g.Later(() => g.StartCoroutine(Prepare(g)));
            }
            else
            {
                // a browser opens a tab only inside a click: on WebGL the tab opens on this press's release (NaadamyPointer.jslib)
                var e = Event.current; bool down = e.type == EventType.MouseDown; var at = e.mousePosition;
                bool hit = g.Btn(Loc.L("Төлбөрийн хуудсыг нээх", "Open the payment page"), true, 48);
                if (down && GUILayoutUtility.GetLastRect().Contains(at)) Open(url);
                if (hit) { state = "waiting"; nextCheck = Time.realtimeSinceStartup + 5; }
            }
            if (state == "waiting" && g.Btn(Loc.L("Төлсөн, шалгах", "I paid, check"), false, 40)) g.StartCoroutine(g.RefreshPass());
            g.Small(Loc.L("Төлбөрийг Wire (wire.mn) хүлээн авна. Карт, банкны мэдээлэл Naadamy-д хадгалагдахгүй.", "Payment is taken by Wire (wire.mn). No card or bank details are kept by Naadamy."));
        }
#if UNITY_WEBGL && !UNITY_EDITOR
        [System.Runtime.InteropServices.DllImport("__Internal")] static extern void NaadamyOpenOnRelease(string url); // Plugins/WebGL/NaadamyPointer.jslib
        static void Open(string url) => NaadamyOpenOnRelease(url);
#else
        static void Open(string url) => Application.OpenURL(url);
#endif
        /** Gets Wire's payment page from the server (a new payment each time). */
        IEnumerator Prepare(Game g)
        {
            state = "busy"; J a = null;
            yield return g.PayCall("/api/pay/wire/start", "POST", r => a = r);
            if (closed) yield break;
            if (a["paid"].B) { yield return g.RefreshPass(); state = ""; yield break; }
            string u = a["url"].S;
            if (!a["ok"].B || string.IsNullOrEmpty(u) || !u.StartsWith("https://pay.wire.mn/")) { state = "error"; yield break; }
            url = u; state = "";
        }
        public override void Press(Game g) => g.Close();
    }
}
