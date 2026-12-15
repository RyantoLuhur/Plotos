import { useEffect, useRef, useState, type ReactNode } from "react";
import { getAccountId } from "../api/client";
import { InteractiveGlobe } from "../components/InteractiveGlobe";
import { PlotosMark } from "../components/PlotosMark";
import { ScrollJourney } from "../components/ScrollJourney";
import { PHASE_HOURS, PHASE_TITLES, PLOTOS_TRACKS, type PreviewPanel } from "../data/plotosPreview";
import "./landing.css";

type Info = "employers" | "pricing" | "privacy" | "evidence" | null;
const information = {
  employers: ["Evidence before applications.", "Plotos helps students and graduates compare their skills with a role’s requirements and build project evidence. Employer accounts, recruiter messaging, and hiring tools are not available in this version. Candidates apply independently on the original job site."],
  pricing: ["Explore before you begin.", "The illustrative preview, live assessment, and personalized workspace are available here. Commercial plans and paid subscriptions have not been announced. There is no checkout or payment collection in this app."],
  privacy: ["Your profile stays in your control.", "Review your extracted CV and optional curriculum before running an assessment. Uploaded PDFs (CV, curriculum, or capstone reports) are parsed without being retained by the upload service. Confirmed profiles, saved jobs, roadmaps, and capstone progress are stored in your workspace; your browser holds the session token. Plotos does not send applications or contact recruiters for you."],
  evidence: ["Know what a match means.", "A match score compares your confirmed profile with job requirements. It is not a hiring probability or proof of mastery. Live postings include structured qualifications, responsibilities, benefits, and direct apply links. Capstone reviews check submitted evidence for quotes without running code or confirming authorship; level updates require your confirmation."],
};

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, []);
  return <dialog ref={ref} className="plotos-dialog" aria-labelledby="preview-dialog-title" onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="dialog-content"><button className="dialog-close" aria-label="Close dialog" onClick={onClose}>×</button><p className="eyebrow">PLOTOS / A CLEARER NEXT STEP</p><h2 id="preview-dialog-title">{title}</h2>{children}</div>
  </dialog>;
}


export function LandingPage({ onStart, onExplore, onEnterWorld }: { onStart: () => void; onExplore: () => void; onEnterWorld: () => void }) {
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState<Info>(null);
  const [trackId, setTrackId] = useState("data");
  const [location, setLocation] = useState("Worldwide");
  const [selectedJob, setSelectedJob] = useState(0);
  const [panel, setPanel] = useState<PreviewPanel>("requirements");
  const [task, setTask] = useState<number | null>(null);
  const [markings, setMarkings] = useState<Record<string, string>>({});
  const embedded = window.self !== window.top;
  const track = PLOTOS_TRACKS.find(item => item.id === trackId)!;
  const jobTitle = selectedJob ? track.alternative : track.role;
  const taskKey = `${trackId}:${selectedJob}:${task}`;
  const scrollPreview = (nextPanel: PreviewPanel) => { setPanel(nextPanel); setMenu(false); document.getElementById("discover")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); };

  return <div className="plotos-landing">
    <a href="#main-content" className="skip-link">Skip to content</a>
    <header className="plotos-nav"><div className="plotos-container nav-inner">
      <a className="plotos-brand" href="#" aria-label="Plotos home"><PlotosMark/><span>plotos</span></a>
      <nav aria-label="Main navigation" className={menu ? "main-links is-open" : "main-links"} id="main-links">
        <button onClick={() => scrollPreview("requirements")}>Preview</button><button onClick={onExplore}>Explore Roles</button><button onClick={() => { setMenu(false); document.getElementById("how-it-works")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }}>How it works</button>
      </nav>
      <div className="nav-actions"><a className="nav-signin" href="/account">{getAccountId() ? "My workspace" : "Sign in"}</a>{!embedded && <button className="nav-signin" onClick={onEnterWorld}>3D world</button>}<button className="hardware-button compact" onClick={onStart}>Check my skills</button><button className="menu-toggle" aria-controls="main-links" aria-expanded={menu} aria-label={menu ? "Close navigation" : "Open navigation"} onClick={() => setMenu(!menu)}>{menu ? "×" : "☰"}</button></div>
    </div></header>

    <main id="main-content">
      <section className="hero plotos-container" aria-labelledby="hero-title">
        <div className="hero-copy"><span className="announcement"><span className="little-star">✧</span> Your next step, with evidence</span>
          <h1 id="hero-title">Build your next <span>opportunity.</span></h1>
          <p className="hero-description">Understand how your skills match real roles. Turn a selected gap into a focused learning roadmap.</p>
          <div className="action-row"><button className="hardware-button" onClick={onStart}>Check my skills</button><button className="text-action" onClick={onExplore}>Explore a career <span aria-hidden="true">↗</span></button>{!embedded && <button className="text-action" onClick={onEnterWorld}>Enter 3D world <span aria-hidden="true">→</span></button>}</div>
          <p className="hero-note">All majors. Worldwide. Your evidence.</p>
        </div>
        <div className="hero-sculpture"><InteractiveGlobe variant="hero" selectedLocation={location} onSelectLocation={setLocation} /><span className="sculpture-caption" aria-hidden="true">A LITTLE DIRECTION. A WORLD OF POSSIBILITY.</span></div>
      </section>

      <section className="perspectives plotos-container" aria-labelledby="perspectives-title">
        <p id="perspectives-title" className="eyebrow">DIFFERENT STARTING POINTS. A CLEARER WAY FORWARD.</p>
        <div className="perspective-grid">
          {[ ["Students", "Your coursework is a starting point.", "See how what you’re learning connects to what a role asks for.", "◎"], ["Graduates", "Give your next step a direction.", "Find the gaps that matter, then build project evidence around them.", "◇"], ["A hiring perspective", "Make the evidence visible.", "Connect skills, practical work, and learning to role requirements.", "⌁"] ].map(([title, heading, body, icon]) => <article key={title}><span className="perspective-icon" aria-hidden="true">{icon}</span><p className="perspective-label">{title}</p><h2>{heading}</h2><p>{body}</p></article>)}
        </div>
      </section>

      <section className="discovery plotos-container chapter" id="discover" aria-labelledby="discover-title">
        <div className="section-intro"><span className="chapter-glyph" aria-hidden="true">⌘</span><p className="eyebrow">THE RIGHT ROLE STARTS WITH YOU</p><h2 id="discover-title">Your curriculum.<br/>A world of possibilities.</h2><p>Discover jobs based on your curriculum.<br/>See what fits, what’s missing, and what to build next.</p></div>
        <div className="preview-filters"><div className="track-controls" role="group" aria-label="Example curriculum track">{PLOTOS_TRACKS.map(item => <button key={item.id} aria-pressed={trackId === item.id} onClick={() => { setTrackId(item.id); setSelectedJob(0); }}>{item.label}</button>)}</div></div>
        <div className="product-frame">
          <div className="preview-topbar"><span><PlotosMark/> YOUR CAREER WORKSPACE</span><span className="sample-pill">Workspace preview</span></div>
          <div className="preview-workspace">
            <aside className="job-preview"><div className="preview-section-label"><span>Explore roles</span><span>02 EXAMPLES</span></div>
              {[track.role, track.alternative].map((title, i) => <button key={title} className={`job-card ${selectedJob === i ? "selected" : ""}`} aria-pressed={selectedJob === i} onClick={() => setSelectedJob(i)}><span className="job-company"><span className="company-tile" aria-hidden="true">{i ? "n" : "a"}</span>Example company<span className="job-arrow" aria-hidden="true">↗</span></span><strong>{title}</strong><span className="job-meta">{location} · {i ? "Internship" : "Entry level"}</span><span className="job-skills">{[track.skill, ...track.matched.slice(0,2)].map(skill => <span key={skill}>{skill}</span>)}</span><span className="match-row"><span>Profile match</span><span className="match-score">{track.score - i * 9}<small>%</small></span></span><span className="match-track"><span style={{ width: `${track.score - i * 9}%` }}/></span></button>)}
              <p className="preview-aside-note">Curious about another role?<br/><button className="inline-link" onClick={onStart}>Start with your own CV</button></p>
            </aside>
            <div className="preview-detail">
              <div className="detail-heading"><span className="eyebrow">YOUR NEXT STEP</span><h3>{jobTitle}</h3><p>Example profile · Year 3 student</p></div>
              <div className="preview-tabs" role="tablist" aria-label="Job details">{(["requirements", "curriculum", "roadmap"] as PreviewPanel[]).map((tab, i, tabs) => <button key={tab} role="tab" id={`tab-${tab}`} aria-selected={panel === tab} aria-controls="preview-panel" tabIndex={panel === tab ? 0 : -1} onClick={() => setPanel(tab)} onKeyDown={e => { if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) { e.preventDefault(); const next = e.key === "Home" ? 0 : e.key === "End" ? 2 : (i + (e.key === "ArrowRight" ? 1 : 2)) % 3; setPanel(tabs[next]); document.getElementById(`tab-${tabs[next]}`)?.focus(); } }}>{tab === "requirements" ? "Skill match" : tab === "curriculum" ? "Curriculum" : "Roadmap"}</button>)}</div>
              <div id="preview-panel" role="tabpanel" aria-labelledby={`tab-${panel}`} tabIndex={0} className="preview-panel">
                {panel === "requirements" && <><div className="panel-caption"><h4>A little clarity on your skills.</h4><p>Separate what’s missing from what needs proof.</p></div>{track.matched.map(skill => <div className="requirement-row" key={skill}><span><span className="state-symbol">✓</span>{skill}</span><span className="quiet-badge">Matched</span></div>)}<div className="requirement-row"><span><span className="state-symbol">◌</span>{track.skill}</span><span className="quiet-badge">Needs proof</span></div><div className="requirement-row"><span><span className="state-symbol">＋</span>{track.absentSkill}</span><span className="quiet-badge">Missing</span></div><div className="preview-next"><p><strong>Focus on {track.skill}.</strong><br/>Build something that shows what you know.</p><button className="hardware-button compact" onClick={() => setPanel("roadmap")}>Show roadmap</button></div></>}
                {panel === "curriculum" && <><div className="panel-caption"><h4>Coursework, in context.</h4><p>Illustrative mappings from an example curriculum.</p></div><div className="coverage-row"><div><strong>{track.skill}</strong><span>{track.course}</span><p>{track.outcome}</p></div><span className="quiet-badge">Covered</span></div><div className="coverage-row"><div><strong>{track.laterSkill}</strong><span>{track.laterCourse}</span><p>Coming in your curriculum; not an urgent gap.</p></div><span className="quiet-badge">Scheduled for a later year</span></div><div className="coverage-row"><div><strong>{track.uncertainSkill}</strong><p>The course description needs more detail.</p></div><span className="quiet-badge">Unclear</span></div><div className="coverage-row"><div><strong>{track.absentSkill}</strong><p>No supporting course evidence in this example.</p></div><span className="quiet-badge">Not found in the provided curriculum</span></div><p className="panel-footnote">Course coverage does not prove mastery. Your CV and project evidence stay separate.</p></>}
                {panel === "roadmap" && <><div className="panel-caption roadmap-caption"><div><h4>{track.skill}</h4><p>One skill. Four purposeful phases.</p></div><span className="quiet-badge">Skill roadmap</span></div><div className="phase-list">{PHASE_TITLES.map((title, i) => <button key={title} className="phase-row" onClick={() => setTask(i)}><span className={`phase-node ${markings[`${trackId}:${selectedJob}:${i}`] === "known" ? "is-known" : ""}`}>{markings[`${trackId}:${selectedJob}:${i}`] === "known" ? "✓" : `0${i+1}`}</span><span><strong>{title}</strong><span>{track.topics[i]}</span></span><span className="phase-open" aria-hidden="true">↗</span></button>)}</div><div className="roadmap-total"><span>20 hours · AI estimate</span><span>4 phases</span></div><p className="panel-footnote">Planning estimates, not measured learning time. Select a phase to explore it.</p></>}
              </div>
            </div>
          </div>
          <div className="preview-bottom"><span>Preview data · Sign in to search live postings</span><span>Profile-to-requirement match, not hiring probability.</span></div>
        </div>
        <div className="under-preview"><p>Your role doesn’t have to fit a dropdown.<br/>Plotos accepts any target role, in any location.</p><button className="text-action" onClick={onStart}>Check my skills <span aria-hidden="true">↗</span></button></div>
      </section>

      <section className="how-it-works plotos-container chapter" id="how-it-works" aria-labelledby="journey-title"><p className="eyebrow">FROM WHERE YOU ARE TO WHAT’S NEXT</p><h2 id="journey-title">A clear path.<br/>One step at a time.</h2><p className="section-description">You choose the destination. We help you understand<br className="desktop-break"/> the skills and evidence along the way.</p><ScrollJourney/>
        <div className="capability-field">{[["◎", "Your curriculum, in context", "Completed courses, future modules, and unclear coverage stay distinct. No curriculum? Start with your CV."], ["◇", "One skill per roadmap", "Choose a gap. Follow a focused skill tree with practical milestones, learning links, and an optional capstone review."], ["⌁", "Workspace & verified evidence", "Track saved jobs, application stages, and roadmap progress in My workspace. Level updates happen only when you confirm."]].map(([icon,title,body]) => <article key={title}><span className="capability-icon" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{body}</p></article>)}</div>
      </section>

      <section className="closing plotos-container"><PlotosMark/><h2>Your next chapter<br/>starts with a skill.</h2><p>A clearer view of your potential. A practical place to begin.</p><button className="hardware-button" onClick={onStart}>Check my skills</button></section>
      <div className="wordmark-horizon" aria-hidden="true"><span>plotos</span></div>
    </main>
    <footer className="plotos-footer plotos-container"><div className="footer-identity"><a href="#" className="plotos-brand"><PlotosMark/><span>plotos</span></a><p>Understand the market.<br/>Identify your gaps.<br/>Build your future.</p><span className="footer-copyright">© {new Date().getFullYear()} Plotos</span></div>
      <div><h3>Discover</h3><button onClick={() => scrollPreview("requirements")}>Jobs</button><button onClick={() => scrollPreview("curriculum")}>Curriculum</button><button onClick={onStart}>Skill check</button></div>
      <div><h3>Learn</h3><button onClick={() => scrollPreview("roadmap")}>Skill roadmaps</button><a href="#how-it-works">How it works</a><button onClick={onStart}>Check my skills</button></div>
      <div><h3>Plotos</h3><button onClick={() => setInfo("employers")}>For employers</button><button onClick={() => setInfo("pricing")}>Pricing</button><button onClick={() => setInfo("privacy")}>Your data</button></div>
      <div><h3>Built on evidence</h3><button onClick={() => setInfo("evidence")}>Understanding scores</button><button onClick={() => setInfo("evidence")}>Sources & confidence</button><button onClick={() => setInfo("privacy")}>Your control</button></div>
    </footer>
    {info && <Modal title={information[info][0]} onClose={() => setInfo(null)}><p>{information[info][1]}</p><button className="hardware-button" onClick={() => setInfo(null)}>Got it</button></Modal>}
    {task !== null && <Modal title={`${track.skill}: ${PHASE_TITLES[task]}`} onClose={() => setTask(null)}><span className="quiet-badge">Illustrative phase · {PHASE_HOURS[task]} hours, template estimate</span><h3>{track.topics[task]}</h3><p>Practice this topic in the context of a {jobTitle.toLowerCase()} role. Use the exercise to identify what you can explain confidently and what still needs practice.</p><div className="modal-project"><span className="eyebrow">PROJECT & MILESTONE</span><p>{track.project}</p><p>Milestone: explain your approach and record a small, reproducible example.</p></div><fieldset className="marking-controls"><legend>Where do you stand?</legend>{[["study", "I need to study this"], ["unsure", "Not sure"], ["known", "I already know this"]].map(([value,label])=><label key={value}><input type="radio" name="preview-marking" value={value} checked={(markings[taskKey] ?? "study") === value} onChange={() => setMarkings(old => ({...old, [taskKey]: value}))}/>{label}</label>)}</fieldset><p className="panel-footnote" role="status">{markings[taskKey] === "known" ? "Marked as already known (self-reported). " : ""}Preview only. Markings are not saved and do not change match scores.</p><p className="panel-footnote">No verified resources in this illustrative preview. In an assessment, the roadmap shows checked learning links or a suggested search.</p><button className="hardware-button" onClick={() => setTask(null)}>Back to roadmap</button></Modal>}
  </div>;
}
