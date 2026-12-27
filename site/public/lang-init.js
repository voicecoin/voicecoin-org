  // Set the language before first paint: saved choice, else the browser's.
  (function () {
    var l = null;
    try { l = localStorage.getItem('vc-lang'); } catch (e) {}
    if (l !== 'zh' && l !== 'en') l = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
    var h = document.documentElement;
    h.classList.remove('l-zh', 'l-en');
    h.classList.add('l-' + l);
    h.lang = l === 'zh' ? 'zh-CN' : 'en';
  })();
