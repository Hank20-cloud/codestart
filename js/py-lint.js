// Looks for common mistakes in student Python code WITHOUT running it, so that all of them can be shown at once.
// (Python itself stops at the first error.) It needs Editor.tokenize and PyRunner.
//
// Two kinds of findings:
//   syntax: brackets, quotes, colons, "=" in a condition, indentation. They are shown only when Python itself
//           reports a syntax error, so a program that works is never marked.
//   names:  a name that is never created anywhere in the program (usually a spelling mistake).
var PyLint = (function () {
  var BLOCK_WORDS = { "if": 1, "elif": 1, "else": 1, "for": 1, "while": 1, "def": 1, "class": 1,
    "try": 1, "except": 1, "finally": 1, "with": 1 };
  var PAIRS = { "(": ")", "[": "]", "{": "}" };
  var MODULES = ["random", "math", "time", "string"];
  var MAX_NAME_FINDINGS = 20;

  // Every name Python knows without an import. Too many is safe (a mistake is missed); too few would mark good code.
  var BUILTINS = {};
  ("abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex " +
    "copyright credits delattr dict dir divmod enumerate eval exec exit filter float format frozenset getattr globals " +
    "hasattr hash help hex id input int isinstance issubclass iter len license list locals map max memoryview min " +
    "next object oct open ord pow print property quit range repr reversed round set setattr slice sorted " +
    "staticmethod str sum super tuple type vars zip __import__ __name__ __file__ __doc__ NotImplemented Ellipsis " +
    "BaseException Exception ArithmeticError AssertionError AttributeError BufferError EOFError ImportError " +
    "IndentationError IndexError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError " +
    "NotImplementedError OSError OverflowError RecursionError ReferenceError RuntimeError StopIteration SyntaxError " +
    "SystemError SystemExit TabError TypeError UnboundLocalError UnicodeError ValueError ZeroDivisionError " +
    "IOError FileNotFoundError PermissionError TimeoutError Warning").split(" ").forEach(function (n) { BUILTINS[n] = true; });

  function count(s, ch) { return s.split(ch).length - 1; }

  // ---- Tokens ------------------------------------------------------------------------------------
  // Turns code into a flat list: { k: "name" | "kw" | "str" | "num" | "open" | "close" | "op" | "nl", s, line }.
  function flatten(code) {
    var out = [], line = 1;
    var plain = /\n|[ \t\r\f]+|[A-Za-z_]\w*|==|!=|<=|>=|:=|->|\*\*=?|\/\/=?|<<=?|>>=?|[-+*\/%&|^@]=|[\s\S]/g;
    Editor.tokenize(code).forEach(function (tok) {
      if (tok.t === "com") return;
      if (tok.t === "str" || tok.t === "num") {
        out.push({ k: tok.t, s: tok.s, line: line });
        line += count(tok.s, "\n");
      } else if (tok.t) {
        out.push({ k: tok.t === "kw" ? "kw" : "name", s: tok.s, line: line });
      } else {
        var m;
        plain.lastIndex = 0;
        while ((m = plain.exec(tok.s))) {
          var s = m[0];
          if (s === "\n") { out.push({ k: "nl", s: s, line: line }); line++; }
          else if (/^[ \t\r\f]/.test(s)) continue;
          else if (/^[A-Za-z_]/.test(s)) out.push({ k: "name", s: s, line: line });
          else if (PAIRS[s]) out.push({ k: "open", s: s, line: line });
          else if (s === ")" || s === "]" || s === "}") out.push({ k: "close", s: s, line: line });
          else out.push({ k: "op", s: s, line: line });
        }
      }
    });
    return out;
  }

  // Returns the quote that is missing at the end of a string token, or "" if the string is closed.
  function missingQuote(s) {
    var m = /^[rRbBuUfF]{0,2}("""|'''|"|')/.exec(s);
    if (!m) return "";
    var q = m[1], inner = s.slice(m[0].length);
    if (q.length === 3) return inner.length >= 3 && inner.slice(-3) === q ? "" : q;
    if (!inner.length || inner.slice(-1) !== q) return q;
    var slashes = 0;
    for (var k = inner.length - 2; k >= 0 && inner.charAt(k) === "\\"; k--) slashes++;
    return slashes % 2 ? q : "";
  }

  function indentOf(text) {
    var width = 0, m = /^[ \t]*/.exec(text)[0];
    for (var i = 0; i < m.length; i++) width = m.charAt(i) === "\t" ? (Math.floor(width / 8) + 1) * 8 : width + 1;
    return width;
  }

  // ---- Syntax ------------------------------------------------------------------------------------

  // Groups tokens into statements (a statement can use several lines when it is inside brackets).
  // Also reports brackets and quotes. Returns { statements, problems, broken }.
  // broken is true when the brackets do not match: then the statements cannot be trusted.
  function readStructure(toks) {
    var statements = [], cur = null, stack = [], problems = [], broken = false, badLines = {};

    toks.forEach(function (t) {
      if (t.k === "str") {
        var q = missingQuote(t.s);
        if (q) {
          badLines[t.line] = true;
          problems.push({ line: t.line, text: q.length === 3
            ? "This text starts with " + q + " but never ends. Add " + q + " at the end."
            : "This text is not closed. Add the closing quote ( " + q + " ) at the end of the text." });
          if (q.length === 3) broken = true; // the rest of the program is inside the text
        }
      }
    });

    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.k === "op" && t.s === "\\" && toks[i + 1] && toks[i + 1].k === "nl") { i++; continue; }
      if (t.k === "nl") {
        if (!stack.length && cur) { statements.push(cur); cur = null; }
        continue;
      }
      if (!cur) cur = { toks: [], line: t.line, last: t.line };
      cur.toks.push(t);
      cur.last = t.line + (t.k === "str" ? count(t.s, "\n") : 0);
      if (t.k === "open") {
        stack.push(t);
      } else if (t.k === "close") {
        var open = stack.pop();
        if (!open) {
          broken = true;
          problems.push({ line: t.line, text: "This " + t.s + " has no matching " +
            (t.s === ")" ? "(" : t.s === "]" ? "[" : "{") + " before it." });
        } else if (PAIRS[open.s] !== t.s) {
          broken = true;
          problems.push({ line: t.line, text: "This " + t.s + " does not match the " + open.s + " on line " + open.line +
            ". Use " + PAIRS[open.s] + " here." });
        }
      }
    }
    if (cur) statements.push(cur);
    stack.forEach(function (open) {
      broken = true;
      // A quote that is not closed also hides its bracket: report only the quote.
      if (!badLines[open.line]) {
        problems.push({ line: open.line, text: "The bracket " + open.s + " is never closed. Add " + PAIRS[open.s] + " ." });
      }
    });
    return { statements: statements, problems: problems, broken: broken };
  }

  // Index of the colon that ends the first line of a statement, or -1. Colons inside brackets and lambda are skipped.
  function headerColon(toks) {
    var depth = 0, lambdas = 0;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.k === "open") depth++;
      else if (t.k === "close") depth--;
      else if (depth === 0 && t.k === "kw" && t.s === "lambda") lambdas++;
      else if (depth === 0 && t.k === "op" && t.s === ":") {
        if (lambdas) lambdas--;
        else return i;
      }
    }
    return -1;
  }

  var VALUE_WORDS = { "True": 1, "False": 1, "None": 1 };
  // Operators that need a value on both sides. (+ - * ~ can also start a value, so they are not here.)
  var BINARY_OPS = /^(=|==|!=|<|>|<=|>=|\/|\/\/|%|&|\||\^|<<|>>|([-+*\/%&|^@]|\/\/|\*\*|<<|>>)=)$/;
  var ENDING_OPS = /^(=|==|!=|<|>|<=|>=|\/|\/\/|%|&|\||\^|<<|>>|\+|-|\*|\*\*|@|:=|([-+*\/%&|^@]|\/\/|\*\*|<<|>>)=)$/;
  // Which word may come directly before else / elif / except / finally at the same indentation.
  var MAY_FOLLOW = {
    "elif": ["if", "elif"],
    "else": ["if", "elif", "for", "while", "try", "except"],
    "except": ["try", "except"],
    "finally": ["try", "except", "else"]
  };

  function endsValue(t) { return t.k === "name" || t.k === "num" || t.k === "str" || t.k === "close" || (t.k === "kw" && VALUE_WORDS[t.s]); }
  function startsValue(t) { return t.k === "name" || t.k === "num" || t.k === "str" || (t.k === "kw" && VALUE_WORDS[t.s]); }
  function shown(t) {
    var s = t.s.length > 12 ? t.s.slice(0, 12) + "…" : t.s;
    return t.k === "str" ? s : "\"" + s + "\""; // a text value already has its own quotes
  }

  // Mistakes inside one statement: two values with nothing between them, operators in a row, a missing value,
  // else if, def without brackets, and a colon after a word that is not if / for / def...
  function checkTokens(st) {
    var t = st.toks, first = t[0], last = t[t.length - 1], problems = [];
    var isImport = first.k === "kw" && (first.s === "import" || first.s === "from");

    for (var i = 0; i + 1 < t.length; i++) {
      var a = t[i], b = t[i + 1];
      if (endsValue(a) && startsValue(b) && !(a.k === "str" && b.k === "str") &&
          !(a.k === "num" && b.k === "name" && /^[xXoObBjJeE]/.test(b.s))) {
        problems.push({ line: b.line, text: i === 0 && a.s === "print"
          ? "In Python 3, print needs brackets: print( ... )."
          : shown(a) + " and " + shown(b) + " are next to each other. Something is missing between them, for example + or a comma ( , )." });
        break;
      }
      if (a.k === "op" && b.k === "op" && BINARY_OPS.test(a.s) && BINARY_OPS.test(b.s)) {
        problems.push({ line: b.line, text: "Two operators in a row: " + a.s + " " + b.s + ". A value is missing between them." });
        break;
      }
      if (a.k === "op" && /^[$?`!]$/.test(a.s)) {
        problems.push({ line: a.line, text: "The symbol " + a.s + " is not used in Python here." });
        break;
      }
    }
    if (last.k === "op" && ENDING_OPS.test(last.s) && !(isImport && last.s === "*")) {
      problems.push({ line: last.line, text: "This line ends with " + last.s + ", but a value is missing after it." });
    }
    if (first.k === "kw" && first.s === "else" && t[1] && t[1].k === "kw" && t[1].s === "if") {
      problems.push({ line: first.line, text: "Python uses elif, not else if." });
    }
    if (first.k === "kw" && first.s === "def" && t[1] && t[1].k === "name" && !(t[2] && t[2].k === "open")) {
      problems.push({ line: first.line, text: "A function name needs brackets after it: def " + t[1].s + "( ) :" });
    }
    var isBlockWord = first.k === "kw" && (BLOCK_WORDS[first.s] || first.s === "async" || first.s === "lambda");
    if (last.k === "op" && last.s === ":" && !isBlockWord && !(t.length > 2 && t[1].k === "op" && t[1].s === ":")) {
      problems.push({ line: last.line, text: "This line ends with a colon ( : ), but it does not start with if, elif, else, for, while, def, class, try, except, finally, or with. Check the spelling of the first word." });
    }
    return problems;
  }

  // Colons, "=" in conditions, indentation, and the mistakes in each statement.
  function checkStatements(statements, codeLines) {
    var problems = [], levels = [0], prevIndent = 0, prevOpensBlock = false, prevLine = 0, prevNoColon = false;
    var lastWordAt = {}; // indentation -> the first word of the last statement at that indentation

    statements.forEach(function (st) {
      var first = st.toks[0], last = st.toks[st.toks.length - 1];
      var isHeader = first.k === "kw" && BLOCK_WORDS[first.s];
      var colon = isHeader ? headerColon(st.toks) : -1;
      problems = problems.concat(checkTokens(st));

      if (isHeader && colon < 0) {
        problems.push({ line: st.last, text: "Missing colon ( : ) at the end of this \"" + first.s + "\" line." });
      }
      if (colon > 0 && (first.s === "if" || first.s === "elif" || first.s === "while")) {
        var depth = 0;
        for (var i = 1; i < colon; i++) {
          var t = st.toks[i];
          if (t.k === "open") depth++;
          else if (t.k === "close") depth--;
          else if (depth === 0 && t.k === "op" && t.s === "=") {
            problems.push({ line: t.line, text: "Use == to compare two values. A single = is used to store a value." });
            break;
          }
        }
      }

      var indent = indentOf(codeLines[st.line - 1] || "");
      var top = levels[levels.length - 1];
      if (prevOpensBlock) {
        if (indent <= prevIndent) {
          // After a missing colon the missing colon is the mistake, so do not report this line too.
          if (!prevNoColon) {
            problems.push({ line: st.line, text: "This line needs more spaces at the start, because line " + prevLine +
              " ends with a colon ( : )." });
          }
        } else {
          levels.push(indent);
        }
      } else if (indent > top) {
        problems.push({ line: st.line, text: "This line has extra spaces at the start. Its indentation does not match the lines above it." });
        levels.push(indent); // so the next lines at this level are not all marked again
      } else if (indent < top) {
        while (levels.length > 1 && levels[levels.length - 1] > indent) levels.pop();
        if (levels[levels.length - 1] !== indent) {
          problems.push({ line: st.line, text: "The spaces at the start of this line do not match any line above it." });
          levels.push(indent);
        }
      }
      prevIndent = indent;
      // else, elif, except and finally must follow the matching word at the same indentation.
      var allowed = first.k === "kw" ? MAY_FOLLOW[first.s] : null;
      if (allowed && allowed.indexOf(lastWordAt[indent]) < 0) {
        problems.push({ line: st.line, text: "This \"" + first.s + "\" does not belong to an " + allowed.slice(0, 2).join(" / ") +
          " line. Put it directly under that line, with the same spaces at the start." });
      }
      lastWordAt[indent] = first.k === "kw" ? first.s : "";
      Object.keys(lastWordAt).forEach(function (k) { if (+k > indent) delete lastWordAt[k]; });

      // A header line without its colon still starts a block: the lines after it are meant to be indented.
      prevNoColon = !!isHeader && colon < 0;
      prevOpensBlock = prevNoColon || (last.k === "op" && last.s === ":");
      prevLine = st.last;
    });

    if (prevOpensBlock && !prevNoColon) {
      problems.push({ line: prevLine, text: "This line ends with a colon ( : ), but no indented line follows it." });
    }
    return problems;
  }

  // ---- Names -------------------------------------------------------------------------------------

  var AUGMENTED = /^([-+*\/%&|^@]|\/\/|\*\*|<<|>>)=$/;

  // Adds every name that the program creates (variables, loop variables, functions, parameters, imports...) to bound.
  // This is generous on purpose: when it is not sure, it counts a name as created.
  function collectBound(st, bound) {
    var t = st.toks, depth = 0;
    function bind(x) { if (x && x.k === "name") bound[x.s] = true; }
    function bindFrom(from, to) { for (var j = from; j < to; j++) bind(t[j]); }

    for (var i = 0; i < t.length; i++) {
      var x = t[i];
      if (x.k === "open") depth++;
      else if (x.k === "close") depth--;
      else if (x.k === "kw") {
        if (x.s === "def" || x.s === "class") {
          bind(t[i + 1]);
          if (x.s === "def" && t[i + 2] && t[i + 2].k === "open") {
            var d = 0, j = i + 2;
            for (; j < t.length; j++) {
              if (t[j].k === "open") d++;
              else if (t[j].k === "close" && --d === 0) break;
            }
            bindFrom(i + 2, j);
          }
        } else if (x.s === "import" || x.s === "from" || x.s === "global" || x.s === "nonlocal") {
          bindFrom(i + 1, t.length);
          break;
        } else if (x.s === "for") {
          var e = i + 1;
          while (e < t.length && !(t[e].k === "kw" && t[e].s === "in")) e++;
          bindFrom(i + 1, e);
        } else if (x.s === "as") {
          bind(t[i + 1]);
        } else if (x.s === "lambda") {
          var ld = 0, k = i + 1;
          for (; k < t.length; k++) {
            if (t[k].k === "open") ld++;
            else if (t[k].k === "close") ld--;
            else if (ld === 0 && t[k].k === "op" && t[k].s === ":") break;
          }
          bindFrom(i + 1, k);
        }
      } else if (x.k === "op") {
        if (x.s === "=" || x.s === ":=" || AUGMENTED.test(x.s)) {
          if (depth > 0) {
            bind(t[i - 1]); // a keyword argument, or a default value in def
          } else {
            for (var b = i - 1; b >= 0; b--) {
              var p = t[b];
              if (p.k === "op" && (p.s === "=" || p.s === ":" || p.s === ";")) break;
              if (p.k === "name" && !(b > 0 && t[b - 1].k === "op" && t[b - 1].s === ".")) bind(p);
            }
          }
        } else if (x.s === ":" && depth === 0 && i === 1) {
          bind(t[0]); // x: int = 5
        }
      }
    }
  }

  function distance(a, b) {
    var prev = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      var cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // The known name that looks most like name, or "".
  function closestName(name, bound) {
    if (name.length < 3) return "";
    var best = "", bestDistance = name.length <= 4 ? 2 : 3, all = Object.keys(bound).concat(Object.keys(BUILTINS));
    all.forEach(function (c) {
      if (c.length < 3 || /^__/.test(c)) return;
      var d = c.toLowerCase() === name.toLowerCase() ? 0 : distance(name, c);
      if (d < bestDistance) { best = c; bestDistance = d; }
    });
    return best;
  }

  function checkNames(statements) {
    var bound = {}, problems = [], seen = {};
    for (var s = 0; s < statements.length; s++) {
      var f = statements[s].toks[0];
      var toks = statements[s].toks;
      if (f.k === "kw" && f.s === "from" && toks.some(function (t) { return t.k === "op" && t.s === "*"; })) return [];
      collectBound(statements[s], bound);
    }
    statements.forEach(function (st) {
      st.toks.forEach(function (x, i) {
        if (x.k !== "name" || bound[x.s] || BUILTINS[x.s]) return;
        if (i > 0 && st.toks[i - 1].k === "op" && st.toks[i - 1].s === ".") return;
        var key = x.line + ":" + x.s;
        if (seen[key]) return;
        seen[key] = true;
        var text;
        if (MODULES.indexOf(x.s) >= 0) {
          text = "\"" + x.s + "\" is not defined. Add  import " + x.s + "  at the top of your program.";
        } else {
          var near = closestName(x.s, bound);
          text = "\"" + x.s + "\" is not defined." + (near ? " Did you mean \"" + near + "\"?" :
            " Check the spelling, or create the variable before you use it.");
        }
        problems.push({ line: x.line, text: text });
      });
    });
    return problems.slice(0, MAX_NAME_FINDINGS);
  }

  // ---- Public ------------------------------------------------------------------------------------

  // Returns { syntax: [{ line, text }], names: [{ line, text }] }.
  function lint(code) {
    var toks = flatten(code);
    var found = readStructure(toks);
    var syntax = found.problems.slice();
    var names = [];
    if (!found.broken && found.statements.length) {
      syntax = syntax.concat(checkStatements(found.statements, code.split("\n")));
      names = checkNames(found.statements);
    }
    return { syntax: syntax, names: names };
  }

  function sorted(list) {
    return list.sort(function (a, b) { return a.line - b.line; });
  }

  // Combines what Python reported when it ran the code (err, or null) with what the checker found.
  // Returns [{ line, text }] sorted by line. The list is empty when the program was stopped by the student.
  function analyze(code, err) {
    var info = err ? PyRunner.errorInfo(err) : null;
    if (info && /CODESTART_STOPPED/.test(info.message)) return [];
    var found = lint(code), out = [];

    if (info) {
      var friendly = PyRunner.friendlyError(err);
      var item = { line: info.line, stops: true,
        text: friendly.text.replace(/^Line \d+: /, "") + (friendly.detail ? "  (" + friendly.detail + ")" : "") };
      if (/^(SyntaxError|IndentationError|TokenError)$/.test(info.name)) {
        out = found.syntax.length ? found.syntax.slice() : [item];
        out.forEach(function (p) { p.stops = true; });
      } else {
        // A name that is not defined is already in found.names, with a better message. It is the error that stopped the program.
        var sameName = info.name === "NameError" && found.names.some(function (n) {
          if (n.line === info.line) n.stops = true;
          return n.line === info.line;
        });
        if (!sameName) out.push(item);
      }
    }
    return sorted(out.concat(found.names));
  }

  // Returns the code with the statements that contain the given lines replaced by "pass".
  // The line numbers stay the same. Returns null if that is not safe (brackets that do not match, or a line
  // such as "if" or "for" that has other lines inside it).
  function removeStatements(code, lines) {
    var found = readStructure(flatten(code));
    if (found.broken) return null;
    var codeLines = code.split("\n"), done = {};
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i], st = null;
      found.statements.forEach(function (s) { if (s.line <= ln && ln <= s.last) st = s; });
      if (!st) return null;
      var first = st.toks[0];
      if (first.k === "kw" && BLOCK_WORDS[first.s]) return null;
      if (done[st.line]) continue;
      done[st.line] = true;
      codeLines[st.line - 1] = /^[ \t]*/.exec(codeLines[st.line - 1])[0] + "pass";
      for (var l = st.line + 1; l <= st.last; l++) codeLines[l - 1] = "";
    }
    return codeLines.join("\n");
  }

  var NOT_REAL_ERRORS = /^(NameError|UnboundLocalError|TimeLimitError|SyntaxError|IndentationError|TokenError)$/;
  var MAX_ROUNDS = 5;

  // Python stops at the first error, so lines after it are never reached. This takes out the lines that stopped
  // the program and runs the rest quietly, again and again, to find the errors that come after.
  // A NameError is not reported in these runs, because it is usually caused by a line that was taken out.
  // Returns a Promise of the same list as analyze(). isCancelled() tells it that the student started another run.
  function analyzeAll(code, err, isCancelled) {
    var out = analyze(code, err);
    var removed = out.filter(function (p) { return p.stops && p.line > 0; }).map(function (p) { return p.line; });
    if (!removed.length) return Promise.resolve(out);

    function next(round) {
      var patched = round < MAX_ROUNDS ? removeStatements(code, removed) : null;
      if (!patched || isCancelled()) return Promise.resolve(sorted(out));
      return PyRunner.runQuiet(patched).then(function (R) {
        var e = R.error;
        if (isCancelled() || !e || e.line <= 0 || NOT_REAL_ERRORS.test(e.name) || /CODESTART_/.test(e.message) ||
            removed.indexOf(e.line) >= 0) {
          return sorted(out);
        }
        var friendly = PyRunner.friendlyError(R.rawError);
        out.push({ line: e.line, text: friendly.text.replace(/^Line \d+: /, "") +
          (friendly.detail ? "  (" + friendly.detail + ")" : "") + "  Python reaches this line after you fix the problems above." });
        removed.push(e.line);
        return next(round + 1);
      });
    }
    return next(0);
  }

  return { lint: lint, analyze: analyze, analyzeAll: analyzeAll };
})();
