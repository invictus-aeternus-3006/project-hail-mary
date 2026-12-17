/**
 * A split-flap countdown: each figure is a tile whose top half falls forward to reveal
 * the next figure, like a departures board. Groups (days, hours, minutes, seconds) are
 * two tiles each. On first showing, every tile flutters through figures before landing.
 */

interface Tile {
  el: HTMLElement;
  value: string;
  busy: Promise<void>;
}

const FLIP_MS = 300;

function tile(): HTMLElement {
  const t = document.createElement('span');
  t.className = 'flap';
  t.innerHTML =
    '<span class="flap-half flap-top"><b>0</b></span>' +
    '<span class="flap-half flap-bot"><b>0</b></span>' +
    '<span class="flap-half flap-fold-top"><b>0</b></span>' +
    '<span class="flap-half flap-fold-bot"><b>0</b></span>';
  return t;
}

function set(el: HTMLElement, sel: string, v: string): void {
  const b = el.querySelector(`${sel} b`);
  if (b) b.textContent = v;
}

function flipTo(t: Tile, next: string, ms = FLIP_MS, reduced = false): Promise<void> {
  t.busy = t.busy.then(
    () =>
      new Promise<void>((resolve) => {
        if (next === t.value) return resolve();
        const el = t.el;
        if (reduced) {
          ['.flap-top', '.flap-bot', '.flap-fold-top', '.flap-fold-bot'].forEach((s) => set(el, s, next));
          t.value = next;
          return resolve();
        }
        // behind: the new top and the old bottom; in front: the old top falls, the new bottom lands
        set(el, '.flap-top', next);
        set(el, '.flap-fold-top', t.value);
        set(el, '.flap-fold-bot', next);
        set(el, '.flap-bot', t.value);
        el.style.setProperty('--flip-ms', `${ms}ms`);
        el.classList.remove('flipping');
        void el.offsetWidth;
        el.classList.add('flipping');
        window.setTimeout(() => {
          set(el, '.flap-bot', next);
          el.classList.remove('flipping');
          t.value = next;
          resolve();
        }, ms);
      })
  );
  return t.busy;
}

export interface FlapBoard {
  /** Shows the remaining time; figures that change flip. */
  show: (days: number, hours: number, minutes: number, seconds: number) => void;
  /** The opening flutter: every tile runs through figures and lands on the current time. */
  flutter: () => void;
}

export function mountFlapBoard(root: HTMLElement, reduced: boolean): FlapBoard {
  const labels = ['days', 'hours', 'minutes', 'seconds'];
  const tiles: Tile[] = [];
  root.innerHTML = '';
  labels.forEach((label, gi) => {
    const group = document.createElement('span');
    group.className = 'flap-group';
    const pair = document.createElement('span');
    pair.className = 'flap-pair';
    for (let i = 0; i < 2; i++) {
      const el = tile();
      pair.appendChild(el);
      tiles.push({ el, value: '0', busy: Promise.resolve() });
    }
    const cap = document.createElement('i');
    cap.textContent = label;
    group.append(pair, cap);
    root.appendChild(group);
    if (gi < labels.length - 1) {
      const sep = document.createElement('span');
      sep.className = 'flap-sep';
      sep.setAttribute('aria-hidden', 'true');
      root.appendChild(sep);
    }
  });

  let target = '00000000';
  let fluttering = false;
  const digits = (d: number, h: number, m: number, s: number) =>
    [d, h, m, s].map((n) => String(Math.max(0, Math.min(99, n))).padStart(2, '0')).join('');

  return {
    show(d, h, m, s) {
      target = digits(d, h, m, s);
      root.setAttribute('aria-label', `${d} days, ${h} hours, ${m} minutes, ${s} seconds`);
      if (fluttering) return;
      tiles.forEach((t, i) => void flipTo(t, target[i], FLIP_MS, reduced));
    },
    flutter() {
      if (reduced) {
        tiles.forEach((t, i) => void flipTo(t, target[i], 0, true));
        return;
      }
      fluttering = true;
      let done = 0;
      tiles.forEach((t, i) => {
        // each tile runs a few quick figures, the later tiles a little longer
        const runs = 4 + i + Math.floor(Math.random() * 3);
        let chain = Promise.resolve();
        for (let k = 0; k < runs; k++) {
          chain = chain.then(() => flipTo(t, String((Number(t.value) + 1 + Math.floor(Math.random() * 8)) % 10), 95));
        }
        void chain
          .then(() => flipTo(t, target[i], 140))
          .then(() => {
            done++;
            if (done === tiles.length) fluttering = false;
          });
      });
    },
  };
}
