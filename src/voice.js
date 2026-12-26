// Chrome's built-in speech recognition, kept running until it is switched off.
export function listen(lang, on) {
  const rec = new webkitSpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = lang;
  let active = false;
  let running = false;
  let kept = '';

  const join = (a, b) => [a.trim(), b.trim()].filter(Boolean).join(' ');
  const begin = () => {
    if (running) return;
    running = true;
    rec.start();
  };
  const set = (value) => {
    active = value;
    on.state(value);
  };
  rec.onresult = (e) => {
    if (!active) return;
    let guessing = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const said = e.results[i][0].transcript;
      if (e.results[i].isFinal) kept = join(kept, said);
      else guessing += said;
    }
    on.text(join(kept, guessing));
  };
  rec.onerror = (e) => {
    if (e.error !== 'not-allowed' && e.error !== 'service-not-allowed') return;
    set(false);
    on.blocked();
  };
  // Chrome stops listening after a silence; carry on while the button is on
  rec.onend = () => {
    running = false;
    if (active) begin();
  };
  const start = () => {
    set(true);
    begin();
  };
  const stop = () => {
    set(false);
    rec.abort();
  };
  return {
    start,
    stop,
    active: () => active,
    toggle: (typed) => {
      if (active) return stop();
      kept = typed;
      start();
    },
    edited: (value) => { kept = value; },
    language: (value) => { rec.lang = value; },
  };
}
