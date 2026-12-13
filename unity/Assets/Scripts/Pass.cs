// Наадамын эрх (the Naadam pass): 14 900 ₮ once, for this player. It opens the provinces after Khentii (NeedsPass), story
// chapters from the 2nd on, the Mongol script after the vowels (Bichig.cs), unlimited plays of the three Naadam games
// (3 a day each without it) and playing with friends: joining a room by code, live bouts, the online arena.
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

    const int FREE_PLAYS = 3;
    /** One play of a Naadam game ("wrestle", "horse", "archery"): 3 a day each without the pass. False, with the pass
     *  window, once today's are used. */
    public bool NaadamPlay(string game)
    {
        if (HasPass) return true;
        string today = SaveData.DayKey(), k = game + ":" + today;
        V.plays.RemoveAll(p => !p.k.EndsWith(":" + today)); // only today's count
        if (SaveData.Get(V.plays, k) >= FREE_PLAYS) { Toast(Loc.L($"Өнөөдрийн {FREE_PLAYS} тоглолт дууслаа. Маргааш дахин, эсвэл Наадамын эрхээр хязгааргүй.", $"Today's {FREE_PLAYS} plays are used. Come back tomorrow, or play without limits with the Naadam pass.")); OpenPass(); return false; }
        SaveData.Add(V.plays, k, 1); V.Save(); return true;
    }
    /** Playing with friends (a room by code, a live bout, the online arena) needs the pass; false opens its window. */
    public bool WithFriends()
    {
        if (HasPass) return true;
        Toast(Loc.L("Найзуудтайгаа тоглох нь Наадамын эрхээр нээгдэнэ.", "Playing with friends opens with the Naadam pass.")); OpenPass(); return false;
    }

    /** The pass screen, behind the grown-ups' PIN. */
    public void OpenPass() => Open(new ParentGate(() => Open(new PassModal())));

    /** The pay routes run on the website (server/vercel/pay.js): a browser build asks the site it was loaded from
     *  (www.naadamy.com, naadamy-unity.vercel.app, or a home server that has them too), any other build www.naadamy.com. */
    string PayUrl(string path)
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        if (System.Uri.TryCreate(Application.absoluteURL, System.UriKind.Absolute, out var u)) return u.GetLeftPart(System.UriPartial.Authority) + path;
#endif
        return "https://www.naadamy.com" + path;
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
                g.Small(Loc.L("Хэнтийгээс цааших бүх аймаг, Түүхийн аяллын 2-р бүлгээс цааш бүх бүлэг, Монгол бичгийн үе ба үгс, Эрийн гурван наадам хязгааргүй, найзуудтайгаа тоглох нээлттэй.", "Every province after Khentii, every story chapter from the 2nd on, Mongol script syllables and words, unlimited Naadam games and playing with friends are open."));
                if (g.Btn(Loc.L("Хаах", "Close"), true, 44)) g.Later(g.Close);
                return;
            }
            g.Text(Loc.L($"Нэг удаа {PASS_PRICE}. Хэнтийгээс цааших 19 аймаг, Түүхийн аяллын 2-р бүлгээс цаашхи бүх бүлэг, Монгол бичгийн үе ба үгсийг нээнэ. Эрийн гурван наадмыг хязгааргүй (эрхгүй бол өдөрт 3 удаа), найзуудтайгаа тоглоно.", $"{PASS_PRICE}, once. Opens the 19 provinces after Khentii, every story chapter from the 2nd on, and Mongol script syllables and words. The three Naadam games without limits (3 plays a day each without it) and playing with friends."));
            g.Small(Loc.L("Нутаг, бүх хичээл, Басар, Дурсамжийн ном, Улаанбаатар, Төв, Хэнтий, 1-р бүлэг, Монгол бичгийн эгшиг үсэг үнэгүй хэвээр.", "Nutag, every lesson, Basar, the memory book, Ulaanbaatar, Töv, Khentii, chapter 1 and the Mongol script vowels stay free."));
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
                // a browser opens a tab only inside a click: on WebGL the button is armed while drawn, and the browser opens the
                // tab itself when a press ends on it (NaadamyPointer.jslib)
                bool hit = g.Btn(Loc.L("Төлбөрийн хуудсыг нээх", "Open the payment page"), true, 48);
                if (Event.current.type == EventType.Repaint) Arm(url, GUIUtility.GUIToScreenRect(GUILayoutUtility.GetLastRect()));
                if (hit) { Open(url); state = "waiting"; nextCheck = Time.realtimeSinceStartup + 5; }
            }
            if (state == "waiting" && g.Btn(Loc.L("Төлсөн, шалгах", "I paid, check"), false, 40)) g.StartCoroutine(g.RefreshPass());
            g.Small(Loc.L("Төлбөрийг Wire (wire.mn) хүлээн авна. Карт, банкны мэдээлэл Naadamy-д хадгалагдахгүй.", "Payment is taken by Wire (wire.mn). No card or bank details are kept by Naadamy."));
        }
#if UNITY_WEBGL && !UNITY_EDITOR
        [System.Runtime.InteropServices.DllImport("__Internal")] static extern void NaadamyArmOpen(string url, float x, float y, float w, float h); // Plugins/WebGL/NaadamyPointer.jslib
        static void Arm(string url, Rect r) => NaadamyArmOpen(url, r.x, r.y, r.width, r.height);
        static void Open(string url) { } // the browser already opened it on the release (Arm)
#else
        static void Arm(string url, Rect r) { }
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
            // any Wire page (its checkout host is Wire's to choose, not only pay.wire.mn), never another site
            if (!a["ok"].B || !System.Uri.TryCreate(u, System.UriKind.Absolute, out var wu) || wu.Scheme != "https" || !(wu.Host == "wire.mn" || wu.Host.EndsWith(".wire.mn"))) { state = "error"; yield break; }
            url = u; state = "";
        }
        public override void Press(Game g) => g.Close();
    }
}
