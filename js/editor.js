// A simple code box: a textarea with Tab, auto-indent on Enter, and buttons for symbols that are
// hard to type on a phone or tablet keyboard.
var Editor = (function () {
  var SYMBOLS = {
    web: ["<", ">", "/", "=", '"', "'", "(", ")", "{", "}", "[", "]", ";", ":", ".", "+", "-", "*", "!", "&", "|", "#"],
    py: [":", "(", ")", "[", "]", '"', "'", "=", "<", ">", "!", "+", "-", "*", "/", "%", ",", ".", "#", "_"]
  };

  function insert(area, text) {
    area.focus();
    // execCommand keeps the browser's undo (Ctrl+Z). If it is not supported, fall back to setRangeText.
    var ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (e) { ok = false; }
    if (!ok) {
      area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function onKeyDown(e) {
    var area = e.target;
    var unit = area.getAttribute("data-mode") === "py" ? "    " : "  ";
    if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      insert(area, unit);
    } else if (e.key === "Escape") {
      area.blur(); // lets keyboard users press Tab again to leave the editor
    } else if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.isComposing) {
      var before = area.value.slice(0, area.selectionStart);
      var line = before.slice(before.lastIndexOf("\n") + 1);
      var indent = /^[ \t]*/.exec(line)[0];
      if (unit === "    " ? /:\s*(#.*)?$/.test(line) : /[{(\[]\s*$/.test(line)) indent += unit;
      if (indent) {
        e.preventDefault();
        insert(area, "\n" + indent);
      }
    }
  }

  // ---- Python colors -----------------------------------------------------------------------------
  // The colors are drawn by a copy of the text that sits behind the (transparent) textarea.
  // The colors themselves are CSS variables (--tk-*), so they follow the light and dark theme.

  function toSet(words) {
    var set = {};
    words.split(" ").forEach(function (w) { set[w] = true; });
    return set;
  }
  var PY_KEYWORDS = toSet("and as assert async await break class continue def del elif else except finally for from global " +
    "if import in is lambda nonlocal not or pass raise return try while with yield True False None");
  var PY_BUILTINS = toSet("abs all any bin bool chr dict divmod enumerate filter float format hex id input int isinstance " +
    "len list map max min oct ord pow print range repr reversed round set sorted str sum tuple type zip");
  // Groups: 1 comment, 2 string (with prefix like f or r; an unfinished string ends at the end of its line), 3 number,
  // 4 name, 5 bracket.
  var PY_TOKEN = new RegExp(
    "(#[^\\n]*)" +
    "|([rRbBuUfF]{0,2}(?:\"\"\"[\\s\\S]*?(?:\"\"\"|$)|'''[\\s\\S]*?(?:'''|$)" +
    "|\"(?:\\\\.|[^\"\\\\\\n])*(?:\"|(?=\\n)|$)|'(?:\\\\.|[^'\\\\\\n])*(?:'|(?=\\n)|$)))" +
    "|(\\b\\d[\\d_]*(?:\\.[\\d_]*)?(?:[eE][+-]?\\d+)?)" +
    "|([A-Za-z_]\\w*)" +
    "|([()\\[\\]{}])", "g");

  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  // Splits code into pieces: [{ t: "com" | "str" | "num" | "kw" | "bi" | "fn" | null, s: text }].
  function tokenize(text) {
    var tokens = [], last = 0, prev = "", m;
    function add(t, s) { if (s) tokens.push({ t: t, s: s }); }
    PY_TOKEN.lastIndex = 0;
    while ((m = PY_TOKEN.exec(text))) {
      add(null, text.slice(last, m.index));
      last = PY_TOKEN.lastIndex;
      var s = m[0], type = null;
      if (m[1]) type = "com";
      else if (m[2]) type = "str";
      else if (m[3]) type = "num";
      else if (m[4]) {
        var before = text.slice(0, m.index).replace(/[ \t]+$/, "");
        var isAttr = before.slice(-1) === ".";
        var isCall = text.charAt(last) === "(";
        if (PY_KEYWORDS[s]) type = "kw";
        else if (prev === "def" || prev === "class") type = "fn";
        else if (!isAttr && PY_BUILTINS[s]) type = "bi";
        else if (isCall) type = "fn";
        prev = s;
      }
      if (!m[4]) prev = "";
      add(type, s);
    }
    add(null, text.slice(last));
    return tokens;
  }

  // One <div> for each line, so a line can get a background. errLines: line numbers to mark as wrong.
  function highlightHtml(tokens, errLines) {
    var lines = [""];
    tokens.forEach(function (tok) {
      tok.s.split("\n").forEach(function (piece, i) {
        if (i > 0) lines.push("");
        if (piece) lines[lines.length - 1] += tok.t ? '<span class="tk-' + tok.t + '">' + esc(piece) + "</span>" : esc(piece);
      });
    });
    return lines.map(function (html, i) {
      return '<div class="hl-line' + (errLines.indexOf(i + 1) >= 0 ? " hl-err" : "") + '">' + html + "</div>";
    }).join("");
  }

  // Creates the editor inside container. mode is "web" or "py". Returns { area, getValue, setValue, markErrors, clearError }.
  // opts.highlight (Python only) shows the code in colors and lets markError() show the line that is wrong.
  function create(container, value, mode, onChange, opts) {
    var highlight = mode === "py" && !!(opts && opts.highlight);
    var textarea =
      '<textarea class="code-input' + (highlight ? " code-input-hl" : "") + '" spellcheck="false" autocapitalize="off" ' +
      'autocomplete="off" autocorrect="off" aria-label="Code editor. Press Escape, then Tab, to leave the editor."></textarea>';
    container.innerHTML =
      (highlight
        ? '<div class="code-stack"><div class="code-hl" aria-hidden="true"><div class="code-hl-in"></div></div>' + textarea + "</div>"
        : textarea) +
      '<div class="symbols" aria-label="Insert a symbol">' +
      SYMBOLS[mode].map(function (s) {
        return '<button type="button" class="sym" data-sym="' + s.replace(/"/g, "&quot;").replace(/</g, "&lt;") + '">' +
          s.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</button>";
      }).join("") +
      "</div>";

    var area = container.querySelector("textarea");
    area.setAttribute("data-mode", mode);
    area.value = value;
    area.addEventListener("keydown", onKeyDown);

    var hl = highlight ? container.querySelector(".code-hl-in") : null;
    var errLines = [];
    function render() {
      if (!hl) return;
      hl.innerHTML = highlightHtml(tokenize(area.value), errLines);
    }
    if (hl) {
      // The colored copy must move with the textarea when the text scrolls.
      area.addEventListener("scroll", function () {
        hl.style.transform = "translate(" + -area.scrollLeft + "px," + -area.scrollTop + "px)";
      });
      render();
    }

    area.addEventListener("input", function () {
      errLines = []; // the code changed, so an old error mark would point at the wrong place
      render();
      onChange(area.value);
    });

    container.querySelector(".symbols").addEventListener("mousedown", function (e) {
      // Keep the cursor in the editor while the button is pressed.
      if (e.target.classList.contains("sym")) e.preventDefault();
    });
    container.querySelector(".symbols").addEventListener("click", function (e) {
      var btn = e.target.closest(".sym");
      if (btn) insert(area, btn.getAttribute("data-sym"));
    });

    return {
      area: area,
      getValue: function () { return area.value; },
      setValue: function (v) { area.value = v; errLines = []; render(); onChange(v); },
      // Marks the lines that are wrong. lines is a list of line numbers (1 is the first line).
      markErrors: function (lines) {
        if (!hl) return;
        var count = area.value.split("\n").length;
        errLines = [];
        lines.forEach(function (n) {
          n = Math.min(n, count);
          if (n > 0 && errLines.indexOf(n) < 0) errLines.push(n);
        });
        if (!errLines.length) return render();
        errLines.sort(function (a, b) { return a - b; });
        render();
        // Scroll so the first marked line can be seen.
        var lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 24;
        var top = 12 + (errLines[0] - 1) * lineHeight; // 12 = the padding at the top of the box
        if (top < area.scrollTop || top + lineHeight > area.scrollTop + area.clientHeight) {
          area.scrollTop = Math.max(0, top - lineHeight * 2);
        }
      },
      clearError: function () { if (errLines.length) { errLines = []; render(); } }
    };
  }

  return { create: create, tokenize: tokenize };
})();
