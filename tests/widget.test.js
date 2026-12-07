// Tests for the widget (widget/foliobot.js): themes, colours, accent, greeting, follow-ups, read aloud, voice input.
// Run with:  node --test tests/*.test.js
// No dependencies: Node has no DOM, so this file brings a tiny fake one with just the calls the
// widget makes. It checks what the widget sets (attributes, CSS variables, messages), not how
// the result looks; rendering still needs a real browser (see examples/demo.html).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// --- A minimal fake DOM -------------------------------------------------------------------

class FakeStyle {
    constructor() { this.vars = {}; }
    setProperty(name, value) { this.vars[name] = String(value); }
    removeProperty(name) { delete this.vars[name]; }
    getPropertyValue(name) { return this.vars[name] || ''; }
}

class FakeNode {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.parentNode = null;
        this.attributes = {};
        this.listeners = {};
        this.className = '';
        this.style = new FakeStyle();
        this.ownText = '';
        const node = this;
        this.classList = {
            add(name) { if (!this.contains(name)) node.className = (node.className + ' ' + name).trim(); },
            remove(name) { node.className = node.className.split(' ').filter((c) => c !== name).join(' '); },
            contains(name) { return node.className.split(' ').includes(name); }
        };
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
    appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
    }
    removeChild(child) {
        this.children.splice(this.children.indexOf(child), 1);
        child.parentNode = null;
        return child;
    }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
    set textContent(value) { this.children = []; this.ownText = String(value); }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    attachShadow() { this.shadowRoot = new FakeNode('#shadow-root'); return this.shadowRoot; }
    focus() {}
    // Every descendant whose class list contains `className`.
    findAll(className) {
        const found = [];
        const walk = (n) => n.children.forEach((c) => {
            if (c.classList.contains(className)) found.push(c);
            walk(c);
        });
        walk(this);
        return found;
    }
}

globalThis.window = globalThis;
globalThis.document = {
    body: new FakeNode('body'),
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag),
    createTextNode: (text) => { const n = new FakeNode('#text'); n.ownText = String(text); return n; }
};
// The widget asks CSS.supports('color', value) before using a colour. This stand-in accepts
// hex colours only, which is enough to tell valid input from a typo.
globalThis.CSS = { supports: (prop, value) => prop === 'color' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) };

require('../widget/foliobot.js');
const FolioBot = globalThis.FolioBot;

// --- Helpers ------------------------------------------------------------------------------

// Mounts a fresh widget and returns handles to the parts the tests look at.
function mount(config) {
    FolioBot.destroy();
    FolioBot.init(Object.assign({ respond: () => 'ok' }, config));
    const root = document.body.children[0].shadowRoot;
    const wrap = root.findAll('fb')[0];
    return {
        root,
        wrap,
        theme: () => wrap.getAttribute('data-theme'),
        vars: () => Object.assign({}, wrap.style.vars),
        messages: () => root.findAll('fb-msg').map((m) => m.textContent),
        css: root.children[0].textContent
    };
}

test.afterEach(() => FolioBot.destroy());

// --- Themes -------------------------------------------------------------------------------

test('theme defaults to auto', () => {
    assert.equal(mount().theme(), 'auto');
});

test('light, dark and custom are accepted; anything else falls back to auto', () => {
    for (const theme of ['auto', 'light', 'dark', 'custom']) assert.equal(mount({ theme }).theme(), theme);
    assert.equal(mount({ theme: 'blue' }).theme(), 'auto');
    assert.equal(mount({ theme: 42 }).theme(), 'auto');
});

test('setTheme switches the theme after init, and unknown values fall back to auto', () => {
    const w = mount({ theme: 'dark' });
    FolioBot.setTheme('light');
    assert.equal(w.theme(), 'light');
    FolioBot.setTheme('nope');
    assert.equal(w.theme(), 'auto');
});

test('setTheme, open and close are safe to call before init and after destroy', () => {
    FolioBot.destroy();
    assert.doesNotThrow(() => { FolioBot.setTheme('dark'); FolioBot.open(); FolioBot.close(); });
});

// --- Custom colours -----------------------------------------------------------------------

test('colors without a theme means the custom theme', () => {
    const w = mount({ colors: { background: '#0f172a', text: '#e2e8f0' } });
    assert.equal(w.theme(), 'custom');
    assert.equal(w.vars()['--_cfg-bg'], '#0f172a');
    assert.equal(w.vars()['--_cfg-fg'], '#e2e8f0');
});

test('an explicit theme wins over colors, which are kept for a later switch to custom', () => {
    const w = mount({ theme: 'light', colors: { background: '#0f172a' } });
    assert.equal(w.theme(), 'light');
    FolioBot.setTheme('custom');
    assert.equal(w.theme(), 'custom');
    assert.equal(w.vars()['--_cfg-bg'], '#0f172a');
});

test('colour values the browser does not recognise are ignored', () => {
    const w = mount({ colors: { background: 'not-a-colour', text: '#073642', accent: 12 } });
    assert.equal(w.vars()['--_cfg-bg'], undefined);
    assert.equal(w.vars()['--_cfg-fg'], '#073642');
    assert.equal(w.vars()['--_cfg-accent'], undefined);
});

test('setTheme with new colours replaces the old set completely', () => {
    const w = mount({ colors: { background: '#000', text: '#fff', accent: '#f00' } });
    FolioBot.setTheme('custom', { background: '#fdf6e3', text: '#073642' });
    assert.deepEqual(
        [w.vars()['--_cfg-bg'], w.vars()['--_cfg-fg'], w.vars()['--_cfg-accent']],
        ['#fdf6e3', '#073642', undefined]
    );
});

// --- Accent -------------------------------------------------------------------------------

test('accent is unset by default, so hover falls back to the theme text colour', () => {
    assert.equal(mount().vars()['--fb-accent-cfg'], undefined);
});

test('a valid accent is applied and an invalid one is ignored', () => {
    assert.equal(mount({ accent: '#b81828' }).vars()['--fb-accent-cfg'], '#b81828');
    assert.equal(mount({ accent: 'reddish' }).vars()['--fb-accent-cfg'], undefined);
});

test('hover and focus use the accent chain: page CSS, then theme accent, then text colour', () => {
    const { css } = mount();
    assert.match(css, /\.fb-launcher:hover \{ color: var\(--fb-accent, var\(--_t-accent\)\); \}/);
    assert.match(css, /\.fb \{ --_t-accent: var\(--fb-accent-cfg, var\(--_fg\)\); \}/);
    assert.match(css, /\.fb\[data-theme="custom"\] \{[^}]*--_t-accent: var\(--_cfg-accent, var\(--fb-accent-cfg, var\(--_fg\)\)\)/);
});

test('secondary colours are tints of the text colour, not hardcoded white', () => {
    // Hardcoded white overlays would vanish on the light theme.
    assert.doesNotMatch(mount().css, /rgba\(255,\s*255,\s*255/);
});

// --- Greeting -----------------------------------------------------------------------------

test('the greeting is shown once, on first open', () => {
    const w = mount({ greeting: 'Hello there' });
    assert.deepEqual(w.messages(), []);
    FolioBot.open();
    FolioBot.close();
    FolioBot.open();
    assert.deepEqual(w.messages(), ['Hello there']);
});

test('an empty or blank greeting shows no message', () => {
    for (const greeting of ['', '   ', null]) {
        const w = mount({ greeting });
        FolioBot.open();
        assert.deepEqual(w.messages(), [], 'greeting: ' + JSON.stringify(greeting));
    }
});

// --- Follow-up suggestions ----------------------------------------------------------------

// Like a keyboard click: no pointer events and detail 0.
const click = (node) => node.listeners.click.forEach((fn) => fn({ detail: 0 }));
const fire = (node, type, event) => node.listeners[type].forEach((fn) => fn(Object.assign({ button: 0, detail: 1, preventDefault() {} }, event)));
// Long enough for a reply with typingDelay 0 to arrive.
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const chipsOf = (w) => w.root.findAll('fb-chip').map((c) => c.textContent);
const chipBox = (w) => w.root.findAll('fb-chips')[0];
const QUESTIONS = ['One?', 'Two?', 'Three?', 'Four?'];

test('without followUps, suggestions stay hidden after the first question', async () => {
    const w = mount({ suggestions: QUESTIONS, typingDelay: 0 });
    assert.deepEqual(chipsOf(w), ['One?', 'Two?', 'Three?']);
    click(w.root.findAll('fb-chip')[0]);
    await settle();
    assert.equal(chipBox(w).style.display, 'none');
});

test('followUps offers the next unasked suggestions after each reply, until none are left', async () => {
    const w = mount({ suggestions: QUESTIONS, followUps: true, typingDelay: 0 });
    click(w.root.findAll('fb-chip')[0]);
    assert.equal(chipBox(w).style.display, 'none', 'hidden while waiting');
    await settle();
    assert.deepEqual(chipsOf(w), ['Two?', 'Three?', 'Four?']);
    assert.equal(chipBox(w).style.display, '');
    for (let i = 0; i < 3; i++) {
        click(w.root.findAll('fb-chip')[0]);
        await settle();
    }
    assert.deepEqual(chipsOf(w), []);
    assert.equal(chipBox(w).style.display, 'none');
});

test('followUps offers a question again when its reply failed', async () => {
    const w = mount({ suggestions: QUESTIONS, followUps: true, typingDelay: 0, respond: () => { throw new Error('no'); } });
    click(w.root.findAll('fb-chip')[0]);
    await settle();
    assert.deepEqual(chipsOf(w), ['One?', 'Two?', 'Three?']);
});

// --- Read aloud ---------------------------------------------------------------------------

// A stand-in for the browser's speech API that records what would have been said.
function fakeSpeech() {
    const speech = { said: [], cancelled: 0 };
    globalThis.speechSynthesis = {
        speak: (u) => speech.said.push(u.text),
        cancel: () => { speech.cancelled++; speech.said = []; }
    };
    globalThis.SpeechSynthesisUtterance = function (text) { this.text = text; };
    return speech;
}
test.afterEach(() => { delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance; });

function ask(w, text) {
    w.root.findAll('fb-input')[0].value = text;
    w.root.findAll('fb-form')[0].listeners.submit.forEach((fn) => fn({ preventDefault() {} }));
    return settle();
}
const speaker = (w) => w.root.findAll('fb-speak')[0];

test('the speaker button needs both the option and a browser that can speak', () => {
    assert.equal(speaker(mount({ readAloud: true })), undefined, 'no speech API');
    fakeSpeech();
    assert.equal(speaker(mount()), undefined, 'option off');
    assert.equal(speaker(mount({ readAloud: true })).getAttribute('aria-pressed'), 'false');
});

test('nothing is spoken until the visitor switches it on', async () => {
    const speech = fakeSpeech();
    const w = mount({ readAloud: true, greeting: 'Hello there', typingDelay: 0, respond: () => 'An answer.' });
    FolioBot.open();
    await ask(w, 'hi');
    assert.deepEqual(speech.said, []);
    click(speaker(w));
    assert.equal(speaker(w).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(speech.said, ['An answer.'], 'switching on reads the latest reply');
    await ask(w, 'again');
    assert.deepEqual(speech.said, ['An answer.']);
});

test('switching off, closing and destroying each stop the speech', () => {
    for (const stop of [(w) => click(speaker(w)), () => FolioBot.close(), () => FolioBot.destroy()]) {
        const speech = fakeSpeech();
        const w = mount({ readAloud: true, greeting: 'Hello there' });
        FolioBot.open();
        click(speaker(w));
        const before = speech.cancelled;
        stop(w);
        assert.equal(speech.cancelled, before + 1);
    }
});

test('speech the widget did not start is never cancelled', () => {
    const speech = fakeSpeech();
    mount({ readAloud: true });
    FolioBot.open();
    FolioBot.close();
    FolioBot.destroy();
    assert.equal(speech.cancelled, 0);
});

test('addresses are not spelled out, and long replies are split into short pieces', () => {
    const speech = fakeSpeech();
    const long = 'word '.repeat(100).trim();
    const w = mount({ readAloud: true, greeting: 'Email: someone@example.com\nSite: https://example.com/a\n' + long });
    FolioBot.open();
    click(speaker(w));
    assert.deepEqual(speech.said.slice(0, 2), ['Email: link in the chat', 'Site: link in the chat']);
    assert.ok(speech.said.every((piece) => piece.length <= 160));
    assert.equal(speech.said.slice(2).join(' '), long);
});

// --- Voice input --------------------------------------------------------------------------

// A stand-in for the browser's speech recognition. `made` lists every recogniser created.
function fakeRecognition() {
    const made = [];
    globalThis.webkitSpeechRecognition = function () {
        const r = { started: 0, stopped: 0, aborted: 0 };
        r.start = () => { r.started++; };
        r.stop = () => { r.stopped++; };
        r.abort = () => { r.aborted++; };
        r.hear = (text) => r.onresult({ results: [[{ transcript: text }]] });
        made.push(r);
        return r;
    };
    return made;
}
test.afterEach(() => { delete globalThis.webkitSpeechRecognition; });

const mic = (w) => w.root.findAll('fb-mic')[0];
const box = (w) => w.root.findAll('fb-input')[0];
const noteOf = (w) => w.root.findAll('fb-note')[0].textContent;
function listen(config) {
    const made = fakeRecognition();
    const w = mount(Object.assign({ voiceInput: true, typingDelay: 0 }, config));
    box(w).value = '';
    FolioBot.open();
    click(mic(w));
    return { w, made, r: made[0] };
}

test('the mic button needs both the option and a browser that can recognise speech', () => {
    assert.equal(mic(mount({ voiceInput: true })), undefined, 'no recognition API');
    const made = fakeRecognition();
    assert.equal(mic(mount()), undefined, 'option off');
    assert.ok(mic(mount({ voiceInput: true })));
    FolioBot.open();
    assert.equal(made.length, 0, 'the mic never starts by itself');
});

test('heard words fill the input box and are not sent', async () => {
    const { w, r } = listen({ greeting: '' });
    assert.equal(r.started, 1);
    assert.equal(mic(w).getAttribute('aria-pressed'), 'true');
    assert.match(noteOf(w), /speech service/);
    r.hear('what apps');
    r.onend();
    await settle();
    assert.equal(box(w).value, 'what apps');
    assert.deepEqual(w.messages(), []);
    assert.equal(mic(w).getAttribute('aria-pressed'), 'false');
    assert.equal(noteOf(w), '');
});

test('heard text is capped at maxLength', () => {
    const { w, r } = listen({ maxLength: 10 });
    r.hear('a'.repeat(50));
    assert.equal(box(w).value.length, 10);
});

test('a second tap stops the mic', () => {
    const { w, made, r } = listen();
    click(mic(w));
    assert.equal(r.stopped, 1);
    assert.equal(made.length, 1);
});

test('closing, sending, typing, hiding the tab and destroying all switch the mic off', () => {
    let hidden;
    document.addEventListener = (type, fn) => { hidden = fn; };
    const ways = {
        close: () => FolioBot.close(),
        send: (w) => ask(w, 'hello'),
        type: (w) => box(w).listeners.input.forEach((fn) => fn()),
        hide: () => { document.hidden = true; hidden(); },
        destroy: () => FolioBot.destroy()
    };
    try {
        for (const [name, way] of Object.entries(ways)) {
            const { w, r } = listen();
            way(w);
            assert.equal(r.aborted, 1, name);
            const value = box(w).value;
            r.hear('too late');
            assert.equal(box(w).value, value, name + ': late words are ignored');
        }
    } finally {
        delete document.addEventListener;
        delete document.hidden;
    }
});

test('the mic is stopped after a time limit, even while words keep coming', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { r } = listen();
    for (let i = 0; i < 6; i++) {
        t.mock.timers.tick(3000);
        r.hear('more');
    }
    t.mock.timers.tick(1999);
    assert.equal(r.stopped, 0);
    t.mock.timers.tick(1);
    assert.equal(r.stopped, 1);
});

test('a blocked microphone is explained', () => {
    const { w, r } = listen();
    r.onerror({ error: 'not-allowed' });
    r.onend();
    assert.match(noteOf(w), /blocked/);
    assert.equal(mic(w).getAttribute('aria-pressed'), 'false');
});

// A mounted widget with the mic not yet touched, and a controllable clock.
function micWidget(t) {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const made = fakeRecognition();
    const w = mount({ voiceInput: true });
    box(w).value = '';
    FolioBot.open();
    return { w, made };
}

test('holding the mic listens until it is released', (t) => {
    const { w, made } = micWidget(t);
    fire(mic(w), 'pointerdown');
    assert.equal(made[0].started, 1);
    t.mock.timers.tick(6000);
    assert.equal(made[0].stopped, 0, 'quiet does not stop a held mic');
    fire(mic(w), 'pointerup');
    assert.equal(made[0].stopped, 1);
    made[0].onend();
    fire(mic(w), 'click');
    assert.equal(made.length, 1, 'the click after a release does not start it again');
});

test('a quick tap leaves the mic on until it goes quiet', (t) => {
    const { w, made } = micWidget(t);
    fire(mic(w), 'pointerdown');
    t.mock.timers.tick(100);
    fire(mic(w), 'pointerup');
    fire(mic(w), 'click');
    assert.equal(made[0].stopped, 0);
    t.mock.timers.tick(3000);
    made[0].hear('still talking');
    t.mock.timers.tick(3999);
    assert.equal(made[0].stopped, 0);
    t.mock.timers.tick(1);
    assert.equal(made[0].stopped, 1);
});

test('a second tap stops a tapped mic, and a right click does nothing', (t) => {
    const { w, made } = micWidget(t);
    fire(mic(w), 'pointerdown', { button: 2 });
    assert.equal(made.length, 0);
    fire(mic(w), 'pointerdown');
    fire(mic(w), 'pointerup');
    fire(mic(w), 'click');
    fire(mic(w), 'pointerdown');
    fire(mic(w), 'pointerup');
    fire(mic(w), 'click');
    assert.equal(made[0].stopped, 1);
    assert.equal(made.length, 1);
});
