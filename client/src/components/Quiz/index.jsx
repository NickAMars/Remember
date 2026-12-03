import React, { Component } from 'react';
import { Link } from 'react-router-dom';
import { withRouter } from '../../utils/withRouter';
import axios from '../../utils/api';
import { safeHref } from '../../utils/safeLink';
import { showToast } from '../../utils/toast';
import formatText from '../../utils/formatText';

const errorText = (err, fallback) =>
  (err && err.response && err.response.data && err.response.data.error) || fallback;

/** Fisher-Yates shuffle (returns a new array). */
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Format seconds as m:ss or h:mm:ss. */
function formatDuration(seconds) {
  if (!seconds) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const COUNTS = [10, 20, 50, 0]; // 0 = all
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TIMER_OPTIONS = [0, 45, 60, 75, 90, 120]; // 0 = off, seconds per question

const initialRun = {
  cards: [],
  index: 0,
  picked: null,      // multiple choice: the option the user chose
  revealed: false,   // flashcard: answer shown
  results: [],       // { card, correct, given, difficulty }
  timeLeft: 0,       // seconds remaining for current question
  shuffledChoices: [], // choices re-shuffled for the current question
  difficulty: null,  // 'easy' | 'medium' | 'hard' for current question
  startedAt: null,   // Date when quiz began (for duration tracking)
};

class Quiz extends Component {
  state = {
    stage: 'setup', // setup | running | done
    folders: [],
    folderUuid: '',
    deckFilter: {}, // deck uuid -> false when left out
    count: 20,
    mode: 'choice', // choice | flash
    timer: 0,       // seconds per question, 0 = off
    loading: false,
    folderName: '',
    dueCounts: null, // { total, byFolder: [{ folderUuid, folderName, count }] }
    history: [],     // past quiz attempts for the selected folder
    answerFontSize: 1.4, // rem
    ...initialRun,
  };

  componentDidMount() {
    document.title = 'Quiz - Remember';
    window.addEventListener('keydown', this.onKey);
    this.loadFolders();
    this.loadDueCounts();
  }

  componentWillUnmount() {
    window.removeEventListener('keydown', this.onKey);
    this.clearTimer();
  }

  clearTimer = () => {
    if (this._timerInterval) {
      clearInterval(this._timerInterval);
      this._timerInterval = null;
    }
  };

  startTimer = () => {
    this.clearTimer();
    const { timer } = this.state;
    if (!timer) return;
    this.setState({ timeLeft: timer });
    this._timerInterval = setInterval(() => {
      this.setState(prev => {
        const next = prev.timeLeft - 1;
        if (next <= 0) {
          this.clearTimer();
          this.onTimeUp();
          return { timeLeft: 0 };
        }
        return { timeLeft: next };
      });
    }, 1000);
  };

  onTimeUp = () => {
    const card = this.card();
    if (!card || this.answered()) return;
    const choice = this.useChoices(card);
    if (choice) {
      // Auto-mark as wrong for multiple choice
      this.setState(prev => ({
        picked: '__timeout__',
        difficulty: null,
        results: [...prev.results, { card, correct: false, given: '(time ran out)', difficulty: null }],
      }));
    } else {
      // For flashcard, reveal and auto-grade wrong
      this.setState({ revealed: true });
      this.grade(false);
    }
  };

  componentDidUpdate(prevProps) {
    const prev = prevProps.match.params.folderUuid;
    const next = this.props.match.params.folderUuid;
    if (prev !== next && next) this.setState({ folderUuid: next, deckFilter: {}, stage: 'setup' });
  }

  loadDueCounts = async () => {
    try {
      const response = await axios.get('/api/review/due');
      this.setState({ dueCounts: response.data });
    } catch {
      // silently ignore — due counts are supplemental
    }
  };

  submitResults = async () => {
    const { results, mode, folderUuid, folderName, startedAt } = this.state;
    if (results.length === 0) return;
    const payload = results.map(result => ({
      subCardUuid: result.card.uuid,
      correct: result.correct,
      mode: mode === 'choice' ? 'choice' : 'flash',
      ...(result.difficulty ? { difficulty: result.difficulty } : {}),
    }));
    try {
      await axios.post('/api/review/results', { results: payload });
    } catch {
      // Results are a bonus for spaced repetition; the quiz itself still finished.
    }
    // Save the attempt for history
    if (folderUuid) {
      const durationSeconds = startedAt ? Math.round((Date.now() - startedAt.getTime()) / 1000) : 0;
      const correct = results.filter(r => r.correct).length;
      try {
        await axios.post('/api/review/attempts', {
          folderUuid,
          folderName: folderName || '',
          mode: mode === 'choice' ? 'choice' : 'flash',
          totalQuestions: results.length,
          correctAnswers: correct,
          durationSeconds,
        });
      } catch {
        // History is supplemental.
      }
      this.loadHistory(folderUuid);
    }
    this.loadDueCounts();
  };

  loadHistory = async (folderUuid) => {
    if (!folderUuid) { this.setState({ history: [] }); return; }
    try {
      const response = await axios.get(`/api/review/attempts/${folderUuid}`);
      this.setState({ history: response.data });
    } catch {
      this.setState({ history: [] });
    }
  };

  startReview = async () => {
    const { folderUuid, count } = this.state;
    if (!folderUuid) return;
    this.setState({ loading: true });
    try {
      const params = {};
      if (count) params.count = count;
      const response = await axios.get(`/api/review/due/${folderUuid}`, { params });
      this.begin(response.data.cards, response.data.folder.name);
    } catch (err) {
      showToast(errorText(err, 'No cards due for review'));
    } finally {
      this.setState({ loading: false });
    }
  };

  loadFolders = async () => {
    try {
      const response = await axios.get('/api/folders');
      const fromUrl = this.props.match.params.folderUuid;
      const usable = response.data.filter(folder => folder.cardCount > 0);
      const folderUuid = (fromUrl && response.data.some(folder => folder.uuid === fromUrl))
        ? fromUrl
        : (usable[0] ? usable[0].uuid : '');
      this.setState({ folders: response.data, folderUuid });
      if (folderUuid) this.loadHistory(folderUuid);
    } catch (err) {
      showToast(errorText(err, 'Failed to load folders'));
    }
  };

  currentFolder() {
    return this.state.folders.find(folder => folder.uuid === this.state.folderUuid);
  }

  includedDecks() {
    const folder = this.currentFolder();
    if (!folder) return [];
    return folder.decks.filter(deck => this.state.deckFilter[deck.uuid] !== false && deck.cardCount > 0);
  }

  start = async () => {
    const folder = this.currentFolder();
    if (!folder) return;
    const decks = this.includedDecks();
    if (decks.length === 0) {
      showToast('Pick at least one deck with cards');
      return;
    }
    this.setState({ loading: true });
    try {
      const params = {};
      if (this.state.count) params.count = this.state.count;
      if (decks.length !== folder.decks.length) params.decks = decks.map(deck => deck.uuid).join(',');
      const response = await axios.get(`/api/folders/${folder.uuid}/quiz`, { params });
      this.begin(response.data.cards, response.data.folder.name);
    } catch (err) {
      showToast(errorText(err, 'Failed to start quiz'));
    } finally {
      this.setState({ loading: false });
    }
  };

  begin = (cards, folderName) => {
    const firstChoices = cards[0] && cards[0].choices ? shuffle(cards[0].choices) : [];
    this.setState({ ...initialRun, cards, shuffledChoices: firstChoices, startedAt: new Date(), folderName: folderName || this.state.folderName, stage: 'running' }, this.startTimer);
    window.scrollTo({ top: 0 });
  };

  card() {
    return this.state.cards[this.state.index];
  }

  // Multiple choice is used when the server could build options for this card.
  useChoices(card) {
    return this.state.mode === 'choice' && card && this.state.shuffledChoices && this.state.shuffledChoices.length > 1;
  }

  pick = (option) => {
    if (this.state.picked !== null) return;
    this.clearTimer();
    const card = this.card();
    const correct = option === card.answer.trim();
    this.setState(prev => ({
      picked: option,
      difficulty: null,
      results: [...prev.results, { card, correct, given: option, difficulty: null }],
    }));
  };

  grade = (correct) => {
    this.clearTimer();
    const card = this.card();
    this.setState(prev => ({ difficulty: null, results: [...prev.results, { card, correct, given: null, difficulty: null }] }), this.next);
  };

  rateDifficulty = (difficulty) => {
    this.setState(prev => {
      const results = [...prev.results];
      if (results.length > 0) results[results.length - 1] = { ...results[results.length - 1], difficulty };
      return { difficulty, results };
    });
  };

  next = () => {
    const { index, cards } = this.state;
    if (index + 1 >= cards.length) {
      this.clearTimer();
      this.setState({ stage: 'done' }, this.submitResults);
      window.scrollTo({ top: 0 });
    } else {
      const nextCard = cards[index + 1];
      const nextChoices = nextCard && nextCard.choices ? shuffle(nextCard.choices) : [];
      this.setState({ index: index + 1, picked: null, revealed: false, difficulty: null, shuffledChoices: nextChoices }, this.startTimer);
    }
  };

  answered() {
    return this.state.results.length > this.state.index;
  }

  onKey = (event) => {
    if (this.state.stage !== 'running') return;
    if (event.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    const card = this.card();
    if (!card) return;
    if (this.useChoices(card)) {
      const choices = this.state.shuffledChoices;
      const choiceNumber = parseInt(event.key, 10);
      if (!this.answered() && choiceNumber >= 1 && choiceNumber <= choices.length) this.pick(choices[choiceNumber - 1]);
      else if (this.answered() && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); this.next(); }
    } else if (!this.state.revealed && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      this.setState({ revealed: true });
    } else if (this.state.revealed && !this.answered()) {
      if (event.key === 'y' || event.key === '1') this.grade(true);
      if (event.key === 'n' || event.key === '2') this.grade(false);
    }
  };

  quit = () => { this.clearTimer(); this.setState({ stage: 'done' }, this.submitResults); };

  folderDueCount(folderUuid) {
    const { dueCounts } = this.state;
    if (!dueCounts || !dueCounts.byFolder) return 0;
    const entry = dueCounts.byFolder.find(dueFolder => dueFolder.folderUuid === folderUuid);
    return entry ? entry.count : 0;
  }

  renderHistory() {
    const { history } = this.state;
    return (
      <div className="quiz__history">
        <h3 className="quiz__history-title">Recent attempts</h3>
        <table className="quiz__history-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Mode</th>
              <th>Score</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {history.map(attempt => {
              const pct = attempt.totalQuestions ? Math.round((attempt.correctAnswers / attempt.totalQuestions) * 100) : 0;
              const date = new Date(attempt.createdAt);
              return (
                <tr key={attempt.uuid}>
                  <td>{date.toLocaleDateString()} {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{attempt.mode === 'choice' ? 'Choice' : 'Flash'}</td>
                  <td className={pct >= 72 ? 'quiz__history-pass' : ''}>{attempt.correctAnswers}/{attempt.totalQuestions} ({pct}%)</td>
                  <td>{formatDuration(attempt.durationSeconds)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  renderSetup() {
    const { folders, folderUuid, count, mode, loading, deckFilter, dueCounts } = this.state;
    const folder = this.currentFolder();
    const decks = this.includedDecks();
    const available = decks.reduce((sum, deck) => sum + deck.cardCount, 0);
    const dueForFolder = this.folderDueCount(folderUuid);

    if (folders.length === 0) {
      return (
        <div className="quiz__panel quiz__empty">
          <h2 className="quiz__heading">Quiz mode</h2>
          <p>Quiz mode works on a folder of decks. You don't have any folders yet.</p>
          <Link className="folders__btn folders__btn--primary" to="/folders">Go to Folders</Link>
        </div>
      );
    }

    return (
      <div className="quiz__panel">
        <h2 className="quiz__heading">Quiz mode</h2>
        <p className="quiz__sub">Pick a folder and test yourself on the cards inside it.</p>

        <label className="quiz__label">Folder</label>
        <select className="quiz__select" value={folderUuid}
          onChange={event => { this.setState({ folderUuid: event.target.value, deckFilter: {} }); this.loadHistory(event.target.value); }}>
          {folders.map(folder => {
            const due = this.folderDueCount(folder.uuid);
            return (
              <option key={folder.uuid} value={folder.uuid} disabled={folder.cardCount === 0}>
                {folder.name} ({folder.cardCount} cards{due > 0 ? `, ${due} due` : ''})
              </option>
            );
          })}
        </select>

        {folder && folder.decks.length > 0 && <>
          <label className="quiz__label">Decks <span className="quiz__hint">click to leave one out</span></label>
          <div className="quiz__chips">
            {folder.decks.map(deck => {
              const on = deckFilter[deck.uuid] !== false && deck.cardCount > 0;
              return (
                <button key={deck.uuid} type="button" disabled={deck.cardCount === 0}
                  className={`quiz__chip ${on ? 'quiz__chip--on' : ''}`}
                  onClick={() => this.setState(prev => ({ deckFilter: { ...prev.deckFilter, [deck.uuid]: !on } }))}>
                  {deck.title} <span className="quiz__chip-count">{deck.cardCount}</span>
                </button>
              );
            })}
          </div>
        </>}

        <label className="quiz__label">Questions</label>
        <div className="quiz__segment">
          {COUNTS.map(questionCount => (
            <button key={questionCount} type="button"
              className={`quiz__seg ${count === questionCount ? 'quiz__seg--on' : ''}`}
              onClick={() => this.setState({ count: questionCount })}>
              {questionCount === 0 ? `All (${available})` : questionCount}
            </button>
          ))}
        </div>

        <label className="quiz__label">Mode</label>
        <div className="quiz__segment">
          <button type="button" className={`quiz__seg ${mode === 'choice' ? 'quiz__seg--on' : ''}`}
            onClick={() => this.setState({ mode: 'choice' })}>Multiple choice</button>
          <button type="button" className={`quiz__seg ${mode === 'flash' ? 'quiz__seg--on' : ''}`}
            onClick={() => this.setState({ mode: 'flash' })}>Flashcard (grade yourself)</button>
        </div>
        <label className="quiz__label">Timer</label>
        <div className="quiz__segment">
          {TIMER_OPTIONS.map(seconds => (
            <button key={seconds} type="button"
              className={`quiz__seg ${this.state.timer === seconds ? 'quiz__seg--on' : ''}`}
              onClick={() => this.setState({ timer: seconds })}>
              {seconds === 0 ? 'Off' : `${seconds}s`}
            </button>
          ))}
        </div>

        <p className="quiz__hint quiz__hint--block">
          {mode === 'choice'
            ? 'Wrong options are taken from other answers in the same folder. Keys 1-4 pick an answer, Enter goes to the next one.'
            : 'Read the question, think of the answer, then reveal it and mark yourself right (Y) or wrong (N).'}
          {this.state.timer > 0 && ` You have ${this.state.timer} seconds per question.`}
        </p>

        <div className="quiz__actions">
          <button className="folders__btn folders__btn--primary quiz__start" disabled={loading || available === 0} onClick={this.start}>
            {loading ? 'Loading...' : 'Start quiz'}
          </button>
          {dueForFolder > 0 && (
            <button className="folders__btn folders__btn--success quiz__start" disabled={loading} onClick={this.startReview}>
              {loading ? 'Loading...' : `Review ${dueForFolder} due card${dueForFolder !== 1 ? 's' : ''}`}
            </button>
          )}
        </div>
        {dueCounts && dueCounts.total > 0 && (
          <p className="quiz__due-banner">
            You have <strong>{dueCounts.total}</strong> card{dueCounts.total !== 1 ? 's' : ''} due for review across your folders.
          </p>
        )}

        {this.state.history.length > 0 && this.renderHistory()}
      </div>
    );
  }

  renderRunning() {
    const { cards, index, picked, revealed, results, folderName, timer, timeLeft, shuffledChoices } = this.state;
    const card = this.card();
    if (!card) return null;
    const correctSoFar = results.filter(result => result.correct).length;
    const answered = this.answered();
    const right = card.answer.trim();
    const choice = this.useChoices(card);
    const progress = ((index + (answered ? 1 : 0)) / cards.length) * 100;
    const timerActive = timer > 0;
    const timerPct = timerActive ? (timeLeft / timer) * 100 : 0;
    const timerUrgent = timerActive && timeLeft > 0 && timeLeft <= 5;

    return (
      <div className="quiz__panel">
        <div className="quiz__top">
          <span>{folderName} · Question {index + 1} of {cards.length}</span>
          <span className="quiz__top-right">
            {timerActive && !answered && (
              <span className={`quiz__timer ${timerUrgent ? 'quiz__timer--urgent' : ''} ${timeLeft === 0 ? 'quiz__timer--expired' : ''}`}>
                {timeLeft}s
              </span>
            )}
            <span>Score {correctSoFar}/{results.length}</span>
          </span>
        </div>
        <div className="quiz__bar"><div className="quiz__bar-fill" style={{ width: `${progress}%` }} /></div>
        {timerActive && !answered && (
          <div className="quiz__timer-bar">
            <div
              className={`quiz__timer-bar-fill ${timerUrgent ? 'quiz__timer-bar-fill--urgent' : ''}`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        )}

        {card.deck && <span className="quiz__deck">{card.deck}</span>}
        <p className="quiz__question">{card.question}</p>

        {choice ? (
          <ol className="quiz__options">
            {shuffledChoices.map((option, optionIndex) => {
              let optionClass = 'quiz__option';
              if (answered) {
                if (option === right) optionClass += ' quiz__option--right';
                else if (option === picked) optionClass += ' quiz__option--wrong';
                else optionClass += ' quiz__option--dim';
              }
              return (
                <li key={optionIndex}>
                  <button className={optionClass} disabled={answered} onClick={() => this.pick(option)}>
                    <span className="quiz__letter">{LETTERS[optionIndex]}</span>
                    <span className="quiz__option-text">{option}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="quiz__flash">
            {revealed
              ? <div className="quiz__answer" style={{ fontSize: `${this.state.answerFontSize}rem` }}>
                  {right ? formatText(right) : <em>No answer saved for this card.</em>}
                </div>
              : <button className="folders__btn folders__btn--primary" onClick={() => this.setState({ revealed: true })}>Show answer</button>}
          </div>
        )}

        {answered && choice && (
          <p className={`quiz__feedback ${picked === right ? 'quiz__feedback--right' : 'quiz__feedback--wrong'}`}>
            {picked === right ? 'Correct!' : picked === '__timeout__' ? "Time's up! The right answer is highlighted." : 'Not quite. The right answer is highlighted.'}
          </p>
        )}
        {(answered || revealed) && card.explanation && (
          <div className="quiz__explanation" style={{ fontSize: `${this.state.answerFontSize * 0.85}rem` }}>
            <strong>Explanation:</strong> {formatText(card.explanation)}
          </div>
        )}
        {(answered || revealed) && (
          <div className="quiz__font-size">
            <button className="quiz__font-btn" onClick={() => this.setState(s => ({ answerFontSize: Math.max(0.8, s.answerFontSize - 0.2) }))}>A−</button>
            <button className="quiz__font-btn" onClick={() => this.setState(s => ({ answerFontSize: Math.min(3, s.answerFontSize + 0.2) }))}>A+</button>
          </div>
        )}
        {(answered || revealed) && safeHref(card.link) && (
          <a className="quiz__link" href={safeHref(card.link)} target="_blank" rel="noopener noreferrer">Learn more</a>
        )}

        {answered && choice && (
          <div className="quiz__difficulty">
            <span className="quiz__difficulty-label">How hard was this?</span>
            <div className="quiz__difficulty-btns">
              <button className={`quiz__diff-btn quiz__diff-btn--easy ${this.state.difficulty === 'easy' ? 'quiz__diff-btn--selected' : ''}`} onClick={() => this.rateDifficulty('easy')}>Easy</button>
              <button className={`quiz__diff-btn quiz__diff-btn--medium ${this.state.difficulty === 'medium' ? 'quiz__diff-btn--selected' : ''}`} onClick={() => this.rateDifficulty('medium')}>Medium</button>
              <button className={`quiz__diff-btn quiz__diff-btn--hard ${this.state.difficulty === 'hard' ? 'quiz__diff-btn--selected' : ''}`} onClick={() => this.rateDifficulty('hard')}>Hard</button>
            </div>
          </div>
        )}

        <div className="quiz__controls">
          <button className="folders__btn" onClick={this.quit}>End quiz</button>
          {choice && answered && (
            <button className="folders__btn folders__btn--primary" onClick={this.next}>
              {index + 1 >= cards.length ? 'See results' : 'Next'}
            </button>
          )}
          {!choice && revealed && !answered && <>
            <button className="folders__btn folders__btn--danger" onClick={() => this.grade(false)}>I missed it</button>
            <button className="folders__btn folders__btn--success" onClick={() => this.grade(true)}>I got it</button>
          </>}
        </div>
      </div>
    );
  }

  renderDone() {
    const { results, folderName, folderUuid } = this.state;
    const correct = results.filter(result => result.correct).length;
    const missed = results.filter(result => !result.correct);
    const pct = results.length ? Math.round((correct / results.length) * 100) : 0;

    return (
      <div className="quiz__panel">
        <h2 className="quiz__heading">Quiz results</h2>
        <p className="quiz__sub">{folderName}</p>
        <div className="quiz__score">
          <span className={`quiz__pct ${pct >= 72 ? 'quiz__pct--pass' : ''}`}>{pct}%</span>
          <span>{correct} of {results.length} correct</span>
        </div>

        <div className="quiz__controls quiz__controls--left">
          {missed.length > 0 && (
            <button className="folders__btn folders__btn--primary" onClick={() => this.begin(missed.map(result => result.card))}>
              Retry {missed.length} missed
            </button>
          )}
          <button className="folders__btn" onClick={() => this.setState({ stage: 'setup' })}>New quiz</button>
          <Link className="folders__btn" to="/folders">Back to folders</Link>
        </div>

        {missed.length > 0 && <>
          <h3 className="quiz__missed-title">Review what you missed</h3>
          <ul className="quiz__missed">
            {missed.map((result) => (
              <li key={result.card.uuid} className="quiz__missed-item">
                <p className="quiz__missed-q">{result.card.question}</p>
                {result.given && <p className="quiz__missed-given"><strong>Your answer:</strong> {result.given}</p>}
                <p className="quiz__missed-a"><strong>Correct answer:</strong> {formatText(result.card.answer)}</p>
                {result.card.explanation && <p className="quiz__missed-explanation"><strong>Explanation:</strong> {formatText(result.card.explanation)}</p>}
                {safeHref(result.card.link) && <a className="quiz__link" href={safeHref(result.card.link)} target="_blank" rel="noopener noreferrer">Learn more</a>}
              </li>
            ))}
          </ul>
        </>}
        {folderUuid && missed.length === 0 && results.length > 0 && <p className="quiz__sub">Perfect score. Nice work!</p>}

        {this.state.history.length > 0 && this.renderHistory()}
      </div>
    );
  }

  render() {
    const { stage } = this.state;
    return (
      <div className="remember quiz">
        {stage === 'setup' && this.renderSetup()}
        {stage === 'running' && this.renderRunning()}
        {stage === 'done' && this.renderDone()}
      </div>
    );
  }
}

export default withRouter(Quiz);
