import { useEffect, useRef } from "react";

const steps = [
  ["Confirm your profile", "Your CV, coursework, and evidence. Reviewed by you."],
  ["Explore roles", "See how your skills relate to real job requirements."],
  ["Choose a gap", "Pick one skill to focus on. Know why it matters."],
  ["Build evidence", "Follow your roadmap. Make something you can show."],
  ["Apply externally", "Open the original posting and take your next step."],
];

export function ScrollJourney() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const paint = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const progress = reduced.matches ? 1 : Math.max(0, Math.min(1, (window.innerHeight * .78 - rect.top) / (rect.height * .85)));
      element.querySelectorAll<SVGPathElement>(".journey-draw").forEach(path => { path.style.strokeDashoffset = String(1 - progress); });
      element.querySelectorAll<SVGCircleElement>("[data-waypoint]").forEach(node => {
        const active = progress >= Number(node.dataset.waypoint) / 4;
        node.style.fill = active ? "#059669" : "#FFFFFF";
        node.style.stroke = active ? "#059669" : "#CBD5E1";
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    paint();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    reduced.addEventListener("change", schedule);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", schedule); window.removeEventListener("resize", schedule); reduced.removeEventListener("change", schedule); };
  }, []);

  const path = "M70 132H155C220 132 200 198 270 198H330C400 198 380 132 450 132H590C660 132 640 198 710 198H820C890 198 870 132 940 132H1090";
  return <div className="scroll-journey" ref={root}>
    <div className="journey-caption"><span>YOUR PATH, AT YOUR PACE</span></div>
    <div className="journey-stage">
      <svg className="journey-desktop" viewBox="0 0 1160 320" fill="none" aria-hidden="true">
        <path d={path} stroke="#E2E8F0" strokeWidth="1.75"/>
        <path className="journey-draw" d={path} pathLength="1" stroke="#3730A3" strokeWidth="2.5" strokeDasharray="1" strokeDashoffset="1"/>
        {[70,330,590,820,1090].map((x,i)=><circle key={i} data-waypoint={i} cx={x} cy={i % 2 ? 198 : 132} r="5.5" strokeWidth="2"/>)}
      </svg>
      <svg className="journey-mobile" viewBox="0 0 40 580" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <path d="M20 25V545" stroke="#E2E8F0" strokeWidth="1.75"/>
        <path className="journey-draw" d="M20 25V545" pathLength="1" stroke="#3730A3" strokeWidth="2.5" strokeDasharray="1" strokeDashoffset="1"/>
        {steps.map((_,i)=><circle key={i} data-waypoint={i} cx="20" cy={25+i*130} r="4.5" strokeWidth="2"/>)}
      </svg>
      <ol className="journey-labels">{steps.map(([title, text], i)=><li key={title}><span className="journey-index">0{i+1}</span><h3>{title}</h3><p>{text}</p></li>)}</ol>
    </div>
    <p className="journey-footnote">A guide to the process. Your scroll position does not represent skill completion.</p>
  </div>;
}
