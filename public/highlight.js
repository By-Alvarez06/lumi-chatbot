/* ==================================================================
 * Resaltador de sintaxis Vanilla seguro (sin dependencias externas)
 * Tokeniza en una sola pasada sobre texto plano y escapa cada fragmento.
 * ================================================================== */
(function () {
  'use strict';

  var HTML_ENTITIES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return HTML_ENTITIES[c];
    });
  }

  var LANG_ALIASES = {
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    py: 'python',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    yml: 'yaml',
    xml: 'html',
    svg: 'html',
    scss: 'css',
    sass: 'css',
    c: 'c-like',
    cpp: 'c-like',
    'c++': 'c-like',
    cs: 'c-like',
    csharp: 'c-like',
    java: 'c-like',
    go: 'c-like',
    golang: 'c-like',
    rust: 'c-like',
    rs: 'c-like',
    php: 'c-like',
    kotlin: 'c-like',
    swift: 'c-like',
  };

  var LANG_LABELS = {
    javascript: 'JavaScript',
    typescript: 'TypeScript',
    python: 'Python',
    bash: 'Bash',
    yaml: 'YAML',
    json: 'JSON',
    html: 'HTML',
    css: 'CSS',
    sql: 'SQL',
    'c-like': 'Código',
  };

  function normalizeLang(lang) {
    if (!lang) return '';
    var clean = String(lang).trim().toLowerCase().replace(/^language-/, '');
    return LANG_ALIASES[clean] || clean;
  }

  function formatLabel(lang) {
    if (!lang) return 'Texto';
    var clean = String(lang).trim().toLowerCase().replace(/^language-/, '');
    if (clean === 'js' || clean === 'jsx') return 'JavaScript';
    if (clean === 'ts' || clean === 'tsx') return 'TypeScript';
    if (clean === 'py') return 'Python';
    if (clean === 'sh' || clean === 'bash' || clean === 'zsh' || clean === 'shell') return 'Bash';
    if (clean === 'yml' || clean === 'yaml') return 'YAML';
    if (clean === 'json') return 'JSON';
    if (clean === 'html' || clean === 'xml' || clean === 'svg') return clean.toUpperCase();
    if (clean === 'css' || clean === 'scss') return clean.toUpperCase();
    if (clean === 'sql') return 'SQL';
    if (LANG_LABELS[clean]) return LANG_LABELS[clean];
    return clean.toUpperCase();
  }

  function wrap(cls, text) {
    return '<span class="' + cls + '">' + escapeHtml(text) + '</span>';
  }

  function runSinglePass(code, rules) {
    var parts = [];
    var sources = [];
    for (var i = 0; i < rules.length; i++) {
      sources.push('(' + rules[i].re.source + ')');
    }
    var flags = rules.some(function (r) { return r.ci; }) ? 'gi' : 'g';
    var combined = new RegExp(sources.join('|'), flags);
    var lastIndex = 0;
    var match;

    while ((match = combined.exec(code)) !== null) {
      if (match.index > lastIndex) {
        parts.push(escapeHtml(code.slice(lastIndex, match.index)));
      }
      var tokenText = match[0];
      var cls = null;
      // Determinar qué regla capturó (grupo = índice + 1, considerando grupos internos)
      var groupCursor = 1;
      for (var r = 0; r < rules.length; r++) {
        if (match[groupCursor] !== undefined) {
          cls = rules[r].cls;
          if (typeof rules[r].render === 'function') {
            parts.push(rules[r].render(tokenText));
            cls = null;
          }
          break;
        }
        groupCursor += 1 + (rules[r].innerGroups || 0);
      }
      if (cls) {
        parts.push(wrap(cls, tokenText));
      } else if (groupCursor >= 1 && parts.length === 0) {
        parts.push(escapeHtml(tokenText));
      }
      lastIndex = match.index + tokenText.length;
      if (tokenText.length === 0) {
        combined.lastIndex++;
      }
    }

    if (lastIndex < code.length) {
      parts.push(escapeHtml(code.slice(lastIndex)));
    }
    return parts.join('');
  }

  var JS_KEYWORDS =
    '\\b(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield|fn|mut|pub|struct|impl|trait|match|func|go|defer|chan|select)\\b';

  var PY_KEYWORDS =
    '\\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield|self|echo|fi|then|elif|done|do|esac|export|local|readonly)\\b';

  var SQL_KEYWORDS =
    '\\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|JOIN|INNER|LEFT|RIGHT|FULL|OUTER|ON|AS|AND|OR|NOT|NULL|IS|IN|LIKE|ORDER|BY|GROUP|HAVING|LIMIT|OFFSET|DISTINCT|UNION|ALL|CASE|WHEN|THEN|ELSE|END|PRIMARY|KEY|FOREIGN|REFERENCES|INDEX|EXISTS|COUNT|SUM|AVG|MIN|MAX)\\b';

  var RULES_CLIKE = [
    { cls: 'tok-comment', re: /\/\/[^\n]*|\/\*[\s\S]*?\*\// },
    { cls: 'tok-string', re: /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/ },
    { cls: 'tok-keyword', re: new RegExp(JS_KEYWORDS) },
    { cls: 'tok-number', re: /\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)\b/ },
    { cls: 'tok-fn', re: /\b[A-Za-z_$][\w$]*(?=\s*\()/ },
  ];

  var RULES_PY_SH = [
    { cls: 'tok-comment', re: /#[^\n]*/ },
    { cls: 'tok-string', re: /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/ },
    { cls: 'tok-var', re: /\$\{[^}\n]+\}|\$[A-Za-z_]\w*/ },
    { cls: 'tok-keyword', re: new RegExp(PY_KEYWORDS) },
    { cls: 'tok-number', re: /\b\d+(?:\.\d+)?\b/ },
    { cls: 'tok-fn', re: /\b[A-Za-z_]\w*(?=\s*\()/ },
  ];

  var RULES_JSON = [
    {
      cls: 'tok-prop',
      re: /"(?:\\[\s\S]|[^"\\])*"(?=\s*:)/,
    },
    { cls: 'tok-string', re: /"(?:\\[\s\S]|[^"\\])*"/ },
    { cls: 'tok-keyword', re: /\b(?:true|false|null)\b/ },
    { cls: 'tok-number', re: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/ },
  ];

  var RULES_SQL = [
    { cls: 'tok-comment', re: /--[^\n]*|\/\*[\s\S]*?\*\// },
    { cls: 'tok-string', re: /'(?:''|[^'])*'/ },
    { cls: 'tok-keyword', re: new RegExp(SQL_KEYWORDS), ci: true },
    { cls: 'tok-number', re: /\b\d+(?:\.\d+)?\b/ },
  ];

  var RULES_CSS = [
    { cls: 'tok-comment', re: /\/\*[\s\S]*?\*\// },
    { cls: 'tok-string', re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/ },
    { cls: 'tok-prop', re: /[a-z-]+(?=\s*:)/ },
    { cls: 'tok-number', re: /#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|dvh|s|ms|deg|fr)?\b/ },
    { cls: 'tok-keyword', re: /@[a-z-]+|!important\b/ },
  ];

  var RULES_HTML = [
    { cls: 'tok-comment', re: /<!--[\s\S]*?-->/ },
    {
      re: /<\/?[A-Za-z][\w:-]*(?:\s+[^<>]*)?\/?>/,
      render: function (tagText) {
        return highlightHtmlTag(tagText);
      },
    },
  ];

  function highlightHtmlTag(tagText) {
    var m = tagText.match(/^(\<\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?>)$/);
    if (!m) return escapeHtml(tagText);
    var open = escapeHtml(m[1]);
    var name = wrap('tok-tag', m[2]);
    var rest = m[3];
    var close = escapeHtml(m[4]);

    var attrRules = [
      { cls: 'tok-string', re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/ },
      { cls: 'tok-attr', re: /[A-Za-z_:][\w:.-]*(?=\s*=|\s|$)/ },
    ];
    return open + name + (rest ? runSinglePass(rest, attrRules) : '') + close;
  }

  var RULES_GENERIC = [
    { cls: 'tok-comment', re: /\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\// },
    { cls: 'tok-string', re: /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/ },
    { cls: 'tok-number', re: /\b\d+(?:\.\d+)?\b/ },
  ];

  function highlight(code, lang) {
    if (typeof code !== 'string') return '';
    var norm = normalizeLang(lang);
    var rules = RULES_GENERIC;
    if (norm === 'javascript' || norm === 'typescript' || norm === 'c-like') {
      rules = RULES_CLIKE;
    } else if (norm === 'python' || norm === 'bash' || norm === 'yaml') {
      rules = RULES_PY_SH;
    } else if (norm === 'json') {
      rules = RULES_JSON;
    } else if (norm === 'sql') {
      rules = RULES_SQL;
    } else if (norm === 'css') {
      rules = RULES_CSS;
    } else if (norm === 'html') {
      rules = RULES_HTML;
    }
    return runSinglePass(code, rules);
  }

  window.LumiHighlight = {
    highlight: highlight,
    normalizeLang: normalizeLang,
    formatLabel: formatLabel,
  };
})();
