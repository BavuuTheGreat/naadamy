// What only the browser knows. The first-person view: Esc in a browser frees a locked mouse without the game ever seeing
// the key, and Unity keeps asking for the lock again on the next click, so FirstPerson.cs asks here who has the mouse.
// The layout: screen pixels per CSS pixel, so the game's units match the web version's sizes (GameUI.cs), and how far a
// wheel or trackpad really scrolled.
mergeInto(LibraryManager.library, {
  /** 1: the game has the mouse; 0: the page has it back while it still has focus (Esc); -1: the page lost focus. */
  NaadamyPointerLock: function () {
    if (document.pointerLockElement) return 1;
    return document.hasFocus() ? 0 : -1;
  },
  /** How far the wheel or trackpad scrolled since the last call, in CSS pixels (Unity only says which way, one step per event). */
  NaadamyWheel: function () {
    var w = window.naadamyWheel;
    if (!w) {
      w = window.naadamyWheel = { acc: 0 };
      window.addEventListener('wheel', function (e) { w.acc += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1); }, { passive: true, capture: true });
    }
    var v = w.acc; w.acc = 0; return v;
  },
  /** The page's devicePixelRatio, capped at 2 like the canvas (WebGLTemplates/Naadamy/index.html). */
  NaadamyDpr: function () { return Math.min(window.devicePixelRatio || 1, 2); },
  /** Arms a button: the next tap or click that ends inside the rect (canvas pixels, top-left origin) opens `url` in a new
   *  tab. A browser only lets a page open a tab inside a click, and Unity hears the click a frame later, so the browser
   *  opens it here itself. (Opening on the release of a down Unity saw missed quick taps: a trackpad tap or a finger sends
   *  down and up before Unity's next frame.) The game re-arms the button every frame it is drawn; an arm lapses after 0.5 s. */
  NaadamyArmOpen: function (urlPtr, x, y, w, h) {
    var t = window.naadamyTap;
    if (!t) {
      t = window.naadamyTap = { at: 0, opened: 0 };
      var up = function (e) {
        var now = Date.now(), c = Module['canvas'];
        if (!t.url || now - t.at > 500 || now - t.opened < 800 || !c) return; // one press fires pointerup and touchend/mouseup
        var p = e.changedTouches && e.changedTouches.length ? e.changedTouches[0] : e, r = c.getBoundingClientRect();
        var px = (p.clientX - r.left) * c.width / r.width, py = (p.clientY - r.top) * c.height / r.height;
        if (px < t.x || py < t.y || px > t.x + t.w || py > t.y + t.h) return;
        t.opened = now; window.open(t.url, '_blank', 'noopener');
      };
      ['pointerup', 'touchend', 'mouseup'].forEach(function (n) { window.addEventListener(n, up, true); });
    }
    t.url = UTF8ToString(urlPtr); t.x = x; t.y = y; t.w = w; t.h = h; t.at = Date.now();
  },
});
