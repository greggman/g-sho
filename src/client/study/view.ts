/**
 * The study pages: the deck list (?study) and a review session
 * (?study=<deck id>, or ?study=all). Loaded on demand with ts-fsrs.
 */
import type {Grade} from 'ts-fsrs';
import type {Dict} from '../dict.ts';
import {h} from '../dom.ts';
import {cardFrame} from '../anki/card-frame.ts';
import {renderTemplate} from '../anki/template.ts';
import {headword, withHeadForm} from '../forms.ts';
import {normalizeJa} from '../../shared/normalize.ts';
import {language, t} from '../i18n.ts';
import {fillJapanese} from '../japanese.ts';
import {renderEntry, rubyWord} from '../render.ts';
import type {CardRow, DeckRow, Store} from '../store/store.ts';
import {fieldsOf} from '../store/table.ts';
import {
  applyDeckDuplicates,
  deckDuplicates,
  type DuplicateChoice,
} from './duplicates.ts';
import {
  DECK_DEFAULTS,
  NOTE_TYPE,
  addToDeck,
  buildQueue,
  defaultDeck,
  markKnown,
  randomId,
  setAddToDeck,
  type DeckCounts,
} from './model.ts';
import {
  RATINGS,
  answer,
  formatInterval,
  preview,
  ratingLabel,
} from './scheduler.ts';

const studyUrl = (deck: string) => `?${new URLSearchParams({study: deck})}`;

/** Sentences together: with a space in English, none in Japanese. */
const sentences = (...parts: string[]) =>
  parts.filter(Boolean).join(language === 'ja' ? '' : ' ');

/** "{n} card" or "{n} cards". */
const cardCount = (n: number) =>
  n === 1 ? t('{n} card', {n}) : t('{n} cards', {n});

function counts(c: DeckCounts) {
  return h(
    'span',
    {class: 'study-counts', title: t('New · learning · to review')},
    h('span', {class: 'count-new'}, String(c.new)),
    h('span', {class: 'count-learning'}, String(c.learning)),
    h('span', {class: 'count-review'}, String(c.review)),
  );
}

// ---- deck list ----

export function renderDecks(store: Store, dict: Dict): HTMLElement {
  defaultDeck(store);
  const page = h('div', {class: 'study-page'});
  const draw = () => {
    const decks = store.decks
      .all()
      .sort((a, b) => a.name.localeCompare(b.name));
    const total = buildQueue(store);
    const target = addToDeck(store);
    page.replaceChildren(
      h(
        'div',
        {class: 'study-head'},
        h('h1', null, t('Study')),
        h(
          'div',
          {class: 'deck-option-buttons'},
          h('a', {class: 'button', href: '?study=browse'}, t('Cards')),
          h('a', {class: 'button', href: '?study=stats'}, t('Stats')),
          h('a', {class: 'button', href: '?import'}, t('Import')),
          total.cards.length > 0 &&
            h(
              'a',
              {class: 'button primary', href: studyUrl('all')},
              t('Study all'),
            ),
        ),
      ),
      h(
        'p',
        {class: 'hint'},
        sentences(
          t(
            'Add words with the “study” button on any entry, or import an Anki deck.',
          ),
          t('Cards are scheduled with FSRS, the algorithm modern Anki uses.'),
        ),
      ),
      h(
        'ul',
        {class: 'deck-list'},
        decks.map(d => deckRow(store, dict, d, draw)),
      ),
      h(
        'div',
        {class: 'deck-tools'},
        h(
          'label',
          null,
          t('Add new words to '),
          h(
            'select',
            {
              onchange: (e: Event) =>
                setAddToDeck(store, (e.target as HTMLSelectElement).value),
            },
            decks.map(d =>
              h('option', {value: d.id, selected: d.id === target.id}, d.name),
            ),
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              const name = prompt(t('Name of the new deck?'))?.trim();
              if (name) {
                store.decks.put({id: randomId(), name, ...DECK_DEFAULTS});
                draw();
              }
            },
          },
          t('New deck'),
        ),
      ),
    );
  };
  draw();
  return page;
}

function deckRow(store: Store, dict: Dict, deck: DeckRow, redraw: () => void) {
  const q = buildQueue(store, [deck.id]);
  const size = store.cards.all().filter(c => c.deckId === deck.id).length;
  const options = h('details', {class: 'deck-options'});
  const number = (
    label: string,
    key: 'newPerDay' | 'reviewsPerDay',
    max: number,
  ) =>
    h(
      'label',
      null,
      label,
      h('input', {
        type: 'number',
        min: 0,
        max,
        value: deck[key],
        onchange: (e: Event) => {
          const v = Math.round(Number((e.target as HTMLInputElement).value));
          if (v >= 0 && v <= max)
            store.decks.put({...fieldsOf(deck), [key]: v});
          redraw();
        },
      }),
    );
  options.append(
    h('summary', null, t('Options and export')),
    number(t('New cards per day '), 'newPerDay', 9999),
    number(t('Most reviews per day '), 'reviewsPerDay', 99999),
    h(
      'label',
      null,
      t('Desired retention '),
      h('input', {
        type: 'number',
        min: 0.7,
        max: 0.99,
        step: 0.01,
        value: deck.retention,
        onchange: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (v >= 0.7 && v <= 0.99) {
            store.decks.put({...fieldsOf(deck), retention: v});
          }
          redraw();
        },
      }),
      h(
        'span',
        {class: 'hint'},
        t(
          ' How likely you are to remember a card when it comes up. Higher means more reviews.',
        ),
      ),
    ),
    h(
      'div',
      {class: 'deck-option-buttons'},
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            const name = prompt(t('Rename the deck'), deck.name)?.trim();
            if (name) store.decks.put({...fieldsOf(deck), name});
            redraw();
          },
        },
        t('Rename'),
      ),
      deck.id !== 'default' &&
        h(
          'button',
          {
            type: 'button',
            class: 'danger',
            onclick: () => {
              if (
                !confirm(
                  t(
                    'Delete “{name}” and its {n} cards? Their review history is kept.',
                    {name: deck.name, n: size},
                  ),
                )
              ) {
                return;
              }
              const cards = store.cards.all().filter(c => c.deckId === deck.id);
              store.facts.delete(...new Set(cards.map(c => c.factId)));
              store.cards.delete(...cards.map(c => c.id));
              store.decks.delete(deck.id);
              if (addToDeck(store).id === deck.id)
                setAddToDeck(store, 'default');
              redraw();
            },
          },
          t('Delete deck'),
        ),
    ),
  );
  options.append(duplicatesSection(store, deck, redraw));
  options.append(exportSection(store, dict, deck, size));
  return h(
    'li',
    {class: 'deck'},
    h(
      'div',
      {class: 'deck-main'},
      h('a', {class: 'deck-name', href: studyUrl(deck.id)}, deck.name),
      h('span', {class: 'hint'}, ` ${cardCount(size)}`),
      counts(q),
      q.cards.length > 0 &&
        h('a', {class: 'button', href: studyUrl(deck.id)}, t('Study')),
    ),
    options,
  );
}

/**
 * "Find words you already know": the deck's unstudied cards for words you
 * study elsewhere or marked known, and what to do with them.
 */
function duplicatesSection(store: Store, deck: DeckRow, redraw: () => void) {
  const body = h('div', null);
  const find = () => {
    const report = deckDuplicates(store, deck.id);
    const n = report.studied.size + report.known.size;
    if (!n) {
      body.replaceChildren(
        h(
          'p',
          {class: 'hint'},
          t(
            'None of this deck’s new cards are words you already study or marked known.',
          ),
        ),
      );
      return;
    }
    let dupChoice: DuplicateChoice = 'copy';
    const choice = (value: DuplicateChoice, label: string) =>
      h(
        'label',
        {class: 'setting'},
        h('input', {
          type: 'radio',
          name: `dups-${deck.id}`,
          checked: value === dupChoice,
          onchange: () => (dupChoice = value),
        }),
        h('span', null, label),
      );
    body.replaceChildren(
      h('p', null, duplicatesFound(report.studied.size, report.known.size)),
      report.studied.size > 0
        ? h(
            'div',
            {class: 'import-choices'},
            choice('copy', t('Give them your schedule for the word')),
            choice('suspend', t('Suspend them')),
          )
        : '',
      report.known.size > 0
        ? h('p', {class: 'hint'}, t('Words marked known are suspended.'))
        : '',
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            const changed = applyDeckDuplicates(
              store,
              report,
              dupChoice,
              'suspend',
            );
            redraw();
            body.replaceChildren(
              h(
                'p',
                {class: 'hint'},
                changed === 1
                  ? t('Done: {n} card changed.', {n: changed})
                  : t('Done: {n} cards changed.', {n: changed}),
              ),
            );
          },
        },
        t('Apply'),
      ),
    );
  };
  body.append(
    h(
      'button',
      {type: 'button', onclick: find},
      t('Find words you already know'),
    ),
  );
  return h(
    'div',
    {class: 'deck-duplicates'},
    h('h3', null, t('Duplicates')),
    body,
  );
}

/** "3 new cards are words you study in other cards, and 1 is …" */
function duplicatesFound(studied: number, known: number): string {
  const vars = {studied, known};
  if (studied && known) {
    if (studied === 1) {
      return known === 1
        ? t(
            '{studied} new card is a word you study in other cards, and {known} is a word you marked known.',
            vars,
          )
        : t(
            '{studied} new card is a word you study in other cards, and {known} are words you marked known.',
            vars,
          );
    }
    return known === 1
      ? t(
          '{studied} new cards are words you study in other cards, and {known} is a word you marked known.',
          vars,
        )
      : t(
          '{studied} new cards are words you study in other cards, and {known} are words you marked known.',
          vars,
        );
  }
  if (studied) {
    return studied === 1
      ? t('{n} new card is a word you study in other cards.', {n: studied})
      : t('{n} new cards are words you study in other cards.', {n: studied});
  }
  return known === 1
    ? t('{n} is a word you marked known.', {n: known})
    : t('{n} are words you marked known.', {n: known});
}

function skippedNote(n: number) {
  if (!n) return '';
  return n === 1
    ? t(
        '{n} note from imported decks was left out: exporting those isn’t supported yet.',
        {n},
      )
    : t(
        '{n} notes from imported decks were left out: exporting those isn’t supported yet.',
        {n},
      );
}

/** Download the deck as an .apkg, or send it to Anki through AnkiConnect. */
function exportSection(store: Store, dict: Dict, deck: DeckRow, size: number) {
  const status = h('p', {class: 'export-status hint'});
  const run = async (work: () => Promise<string>) => {
    status.classList.remove('error');
    try {
      status.textContent = await work();
    } catch (e) {
      status.textContent = (e as Error).message;
      status.classList.add('error');
    }
  };
  const fileName = `${deck.name.replace(/[\\/:*?"<>|]+/g, '_')}.apkg`;
  return h(
    'div',
    {class: 'deck-export'},
    h('h3', null, t('Export to Anki')),
    h(
      'div',
      {class: 'deck-option-buttons'},
      h(
        'button',
        {
          type: 'button',
          disabled: size === 0,
          onclick: () =>
            void run(async () => {
              status.textContent = t('Making the file…');
              const {exportApkg, download} = await import('./export.ts');
              const {blob, skipped} = await exportApkg(store, dict, deck);
              download(blob, fileName);
              return sentences(
                t(
                  'Saved {file}. Open it with Anki (File → Import) to add the deck, with its schedule and review history.',
                  {file: fileName},
                ),
                skippedNote(skipped),
              );
            }),
        },
        t('Download .apkg'),
      ),
      h(
        'button',
        {
          type: 'button',
          disabled: size === 0,
          onclick: () =>
            void run(async () => {
              const [
                {sendToAnki},
                {AnkiConnect, AnkiUnreachable},
                {loadSettings},
              ] = await Promise.all([
                import('./export.ts'),
                import('../anki/connect.ts'),
                import('../anki/settings.ts'),
              ]);
              const settings = loadSettings();
              const anki = new AnkiConnect(settings.url, settings.apiKey);
              try {
                const r = await sendToAnki(anki, store, dict, deck, text => {
                  status.textContent = text;
                });
                const vars = {
                  added: r.added,
                  updated: r.updated,
                  failed: r.failed,
                  deck: deck.name,
                };
                return sentences(
                  r.failed
                    ? t(
                        "Done: {added} added and {updated} updated in Anki's “{deck}” deck, {failed} couldn't be added.",
                        vars,
                      )
                    : t(
                        "Done: {added} added and {updated} updated in Anki's “{deck}” deck.",
                        vars,
                      ),
                  skippedNote(r.skipped),
                );
              } catch (e) {
                if (e instanceof AnkiUnreachable) {
                  throw new Error(
                    t(
                      'Couldn’t reach Anki. Open Anki (with the AnkiConnect add-on), and connect it in Settings → Anki.',
                    ),
                  );
                }
                throw e;
              }
            }),
        },
        t('Send to Anki'),
      ),
    ),
    h(
      'p',
      {class: 'hint'},
      t(
        'The file keeps each card’s schedule and review history. Sending through AnkiConnect adds the words and their due dates.',
      ),
    ),
    status,
  );
}

// ---- a session ----

/** Reviews the due cards of a deck (or all decks) until none are left. */
export function renderSession(
  store: Store,
  dict: Dict,
  deck: string,
): HTMLElement {
  const deckIds = deck === 'all' ? undefined : [deck];
  const deckName =
    deck === 'all'
      ? t('All decks')
      : (store.decks.get(deck)?.name ?? t('Deck'));
  const page = h('div', {class: 'study-session'});
  let last: string | undefined;
  /** what the keyboard does now */
  let keys: (e: KeyboardEvent) => void = () => {};

  const onKey = (e: KeyboardEvent) => {
    if (!page.isConnected) {
      document.removeEventListener('keydown', onKey);
      return;
    }
    const target = e.target as HTMLElement;
    if (
      target.closest('input, textarea, select') ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    ) {
      return;
    }
    keys(e);
  };
  document.addEventListener('keydown', onKey);
  // The search box has focus on load; keys are for the cards here.
  (document.activeElement as HTMLElement | null)?.blur();

  const next = () => {
    const now = Date.now();
    const q = buildQueue(store, deckIds, now);
    // Don't show the card just answered again if there's another.
    const card =
      q.cards.find(c => c.id !== last && c.due <= now + 1000) ??
      q.cards.find(c => c.id !== last) ??
      q.cards[0];
    if (!card) {
      done();
      return;
    }
    void show(card, q);
  };

  const header = (q: DeckCounts) =>
    h(
      'div',
      {class: 'session-head'},
      h('a', {href: '?study', class: 'session-back'}, t('← Decks')),
      h('span', {class: 'session-deck'}, deckName),
      counts(q),
    );

  /** An imported card's two sides, drawn from its note type's template. */
  const importedCard = (card: CardRow) => {
    const fact = store.facts.get(card.factId)!;
    const nt = store.noteTypes.get(fact.noteType);
    const tmpl = nt
      ? nt.kind === 'cloze'
        ? nt.templates[0]
        : (nt.templates[card.ord] ?? nt.templates[0])
      : undefined;
    if (!nt || !tmpl) return undefined;
    const ctx = {
      fields: Object.fromEntries(
        nt.fields.map((f, i) => [f, fact.fields[i] ?? '']),
      ),
      tags: fact.tags,
      deck: store.decks.get(card.deckId)?.name ?? '',
      noteType: nt.name,
      cardName: tmpl.name,
      ord: card.ord,
    };
    const frontHtml = renderTemplate(tmpl.front, {...ctx, side: 'front'});
    const backHtml = renderTemplate(tmpl.back, {
      ...ctx,
      side: 'back',
      frontSide: frontHtml,
    });
    return {
      front: cardFrame(store, frontHtml, nt.css, card.ord),
      back: cardFrame(store, backHtml, nt.css, card.ord),
    };
  };

  const show = async (card: CardRow, q: DeckCounts) => {
    const fact = store.facts.get(card.factId);
    const word = fact?.fields[0] ?? '?';
    // Shown as the spelling it was added as (登る, not its entry's 上る).
    const found = fact?.wordId ? await dict.entry(fact.wordId) : undefined;
    const entry =
      found && fact?.noteType === NOTE_TYPE
        ? withHeadForm(found, normalizeJa(word))
        : found;
    const reading = fact?.fields[1] || undefined;
    const shownAt = Date.now();

    // A card from an imported deck is drawn with its own template.
    const imported =
      fact && fact.noteType !== NOTE_TYPE ? importedCard(card) : undefined;
    // The word links to its search, so it can be looked up from the card.
    const wordLink = (...content: (Node | string)[]) =>
      h(
        'a',
        {
          class: 'card-word',
          href: `?${new URLSearchParams({q: entry ? headword(entry).text : word})}`,
          title: t('Look up {word}', {word}),
        },
        ...content,
      );
    const front = imported
      ? await imported.front
      : h('div', {class: 'card-front', lang: 'ja'}, wordLink(word));
    const backSide = async () => {
      if (!imported) {
        return [
          h(
            'div',
            {class: 'card-front revealed'},
            wordLink(rubyWord({text: word, ...(reading && {reading})})),
          ),
          h(
            'div',
            {class: 'card-back'},
            entry
              ? renderEntry(dict, {entry})
              : h('p', {class: 'card-meaning'}, fact?.fields[2] ?? ''),
          ),
        ];
      }
      const head = entry && headword(entry);
      return [
        await imported.back,
        head &&
          h(
            'p',
            {class: 'card-word-link hint'},
            t('In the dictionary: '),
            h(
              'a',
              {href: `?${new URLSearchParams({q: head.text})}`},
              rubyWord(head),
            ),
          ),
      ];
    };
    // "I know this": not shown again (model.ts markKnown).
    const known = () => {
      markKnown(store, card);
      last = card.id;
      next();
    };
    const knownButton = () =>
      h(
        'button',
        {
          type: 'button',
          class: 'known-card',
          onclick: known,
          title: t('I know this: don’t show it again (K)'),
        },
        t('Known'),
      );
    let revealing = false;
    const reveal = async () => {
      if (revealing) return;
      revealing = true;
      const now = Date.now();
      const due = preview(card, store.decks.get(card.deckId), now);
      const rate = (grade: Grade) => {
        answer(store, card, grade, Date.now(), Date.now() - shownAt);
        last = card.id;
        next();
      };
      keys = e => {
        const r = RATINGS.find(r => r.key === e.key);
        if (r) rate(r.grade);
        else if (e.key === 'k' || e.key === 'K') known();
        else if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          rate(3 as Grade);
        }
      };
      face.replaceChildren(...(await backSide()).filter(n => n !== undefined));
      void fillJapanese(dict, face);
      buttons.replaceChildren(
        ...RATINGS.map(r => {
          const label = ratingLabel(r.grade);
          return h(
            'button',
            {
              type: 'button',
              class: `rate rate-${r.name}`,
              onclick: () => rate(r.grade),
              title: `${label} (${r.key})`,
            },
            h(
              'span',
              {class: 'rate-interval'},
              formatInterval(due.get(r.grade)! - now),
            ),
            h('span', {class: 'rate-label'}, label),
          );
        }),
        knownButton(),
      );
    };
    keys = e => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        void reveal();
      }
    };
    const face = h('div', {class: 'card-face'}, front);
    const buttons = h(
      'div',
      {class: 'card-buttons'},
      h(
        'button',
        {
          type: 'button',
          class: 'primary show-answer',
          onclick: () => void reveal(),
        },
        t('Show answer'),
      ),
    );
    page.replaceChildren(header(q), face, buttons);
  };

  const done = () => {
    keys = () => {};
    const upcoming = store.cards
      .all()
      .filter(c => (!deckIds || deckIds.includes(c.deckId)) && c.reps > 0)
      .sort((a, b) => a.due - b.due)[0];
    page.replaceChildren(
      header({new: 0, learning: 0, review: 0}),
      h(
        'div',
        {class: 'session-done'},
        h('h2', null, t('All done for now')),
        upcoming &&
          h(
            'p',
            null,
            t('The next card is due in {time}.', {
              time: formatInterval(Math.max(0, upcoming.due - Date.now())),
            }),
          ),
        h('a', {class: 'button', href: '?study'}, t('Back to decks')),
      ),
    );
  };

  next();
  return page;
}
