import { Link } from 'react-router-dom';
import { getExercise, WARMUP } from '../data/exercises';
import { ExerciseImage, Icon, TopBar } from '../components/ui';

/** Riscaldamento prima della corsa: gli esercizi uno dopo l'altro, con foto o disegno e spiegazione. */
export function WarmupScreen() {
  return (
    <div className="stack">
      <TopBar title="Riscaldamento" />
      <div className="card info small">
        <strong>Come fare:</strong> prima 5 minuti di cammino veloce (sono già all’inizio di ogni allenamento), poi questi {WARMUP.length} esercizi, uno dopo l’altro. In tutto
        bastano 3–4 minuti. Movimenti morbidi, senza strappi.
      </div>
      {WARMUP.map((id, i) => {
        const ex = getExercise(id);
        return (
          <section key={id} className="card stack tight">
            <div className="row spread">
              <h3 style={{ margin: 0 }}>
                {i + 1}. {ex.name}
              </h3>
            </div>
            <span className="tag track" style={{ alignSelf: 'flex-start' }}>
              {ex.dose}
            </span>
            <ExerciseImage ex={ex} />
            <ol className="howto small">
              {ex.steps.map((s, k) => (
                <li key={k}>{s}</li>
              ))}
            </ol>
            <div className="row wrap" style={{ gap: 16 }}>
              <Link className="small" to={`/guida/${id}`}>
                Errori da evitare →
              </Link>
              <a className="small" href={ex.video} target="_blank" rel="noreferrer">
                Video su YouTube
              </a>
            </div>
          </section>
        );
      })}
      <div className="card ok small">
        Fatto! Ora puoi partire con l’allenamento. Se oggi ci sono le andature, le trovi nella seduta o in <Link to="/guida">Guida → Esercizi</Link>.
      </div>
      <Link className="btn block" to="/">
        <Icon name="check" /> Ho finito il riscaldamento
      </Link>
    </div>
  );
}
