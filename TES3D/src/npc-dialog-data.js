/* -------------------------------------------------------------------------
   Otty — the Plotos guide. Static branching dialogue.

   Everything here is plain data: no LLM, no network. Each node has a line of
   speech and up to a handful of choices. A choice can point at another node
   (`next`) and/or run a host action (`action`).

   Actions understood by the host (main.js):
     { type: 'teleport', target: 'academy' | 'explore' | 'spa' | 'hub' | ... }
     { type: 'close' }
   ------------------------------------------------------------------------- */

export const NPC = {
  name: 'Otty',
  title: 'Plotos Guide',
};

export const HUB_NPC = {
  name: 'Otty',
  title: 'Hub Concierge',
};

export const DIALOG = {
  /* --- Root ------------------------------------------------------------ */
  root: {
    text: "Hi, I'm Otty, the little guide of Plotos. Where do you want to go, or what would you like to know?",
    choices: [
      { label: 'What is Plotos?', next: 'about' },
      { label: 'Where should I go?', next: 'map' },
      { label: 'How do I use the features?', next: 'howto' },
      { label: 'Career tips', next: 'tips' },
      { label: 'Who are you?', next: 'lore' },
    ],
  },

  /* --- About Plotos ---------------------------------------------------- */
  about: {
    text: 'Plotos is a career and curriculum intelligence platform. It helps students and fresh graduates figure out which jobs fit them, what skills they are missing, and how to close those gaps.',
    choices: [
      { label: 'How does it work?', next: 'about_flow' },
      { label: 'Who is it for?', next: 'about_who' },
      { label: 'Is my data safe?', next: 'about_trust' },
      { label: 'Back', next: 'root' },
    ],
  },
  about_flow: {
    text: 'You enter a target role and location. Plotos researches six dimensions of that career, runs a quick skill assessment, then gives you a match score, your missing skills, and a step-by-step learning roadmap.',
    choices: [
      { label: 'What are the six dimensions?', next: 'about_dims' },
      { label: 'Back', next: 'about' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  about_dims: {
    text: 'The six dimensions cover the role itself, market demand, salary, required skills, work style and outlook, plus a reality check with real trade-offs. Every claim is either computed by Plotos or reported with a source.',
    choices: [
      { label: 'Back', next: 'about_flow' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  about_who: {
    text: 'Anyone, really: university students, fresh graduates and educators across all majors. It supports internships, entry-level roles and freelance work, anywhere in the world or remote.',
    choices: [
      { label: 'Is it free?', next: 'about_free' },
      { label: 'Back', next: 'about' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  about_free: {
    text: 'Yes, for this demo it is completely free to explore. You do not need to connect a job board or share private documents.',
    choices: [
      { label: 'Back', next: 'about_who' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  about_trust: {
    text: 'Plotos follows a strict zero-PNC rule: no personal, non-public or confidential data is used without permission. Sources are shown openly, and anything Plotos calculates is clearly separated from anything a source reports.',
    choices: [
      { label: 'What does it not do?', next: 'about_limits' },
      { label: 'Back', next: 'about' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  about_limits: {
    text: 'It does not auto-apply to jobs, message recruiters, or read scanned PDFs. It also will not guess about your skills from a course title alone. It is a guide, not a hiring bot.',
    choices: [
      { label: 'Back', next: 'about_trust' },
      { label: 'Main menu', next: 'root' },
    ],
  },

  /* --- Wayfinding ------------------------------------------------------ */
  map: {
    text: 'Four islands surround the Spawn Plaza. I can walk you there instantly if you like.',
    choices: [
      { label: 'Career Academy (north)', action: { type: 'teleport', target: 'academy' }, next: 'sent_off' },
      { label: 'Explore Pavilion (east)', action: { type: 'teleport', target: 'explore' }, next: 'sent_off' },
      { label: 'Sky Spa (west)', action: { type: 'teleport', target: 'spa' }, next: 'sent_off' },
      { label: 'Plotos Hub (south)', action: { type: 'teleport', target: 'hub' }, next: 'sent_off' },
      { label: 'What is on each island?', next: 'map_info' },
      { label: 'Back', next: 'root' },
    ],
  },
  map_info: {
    text: 'Career Academy is for assessments and job matching. Explore Pavilion is for researching a career. Sky Spa is a calm spot to review your roadmap. Plotos Hub is the main product showcase.',
    choices: [
      { label: 'Take me somewhere', next: 'map' },
      { label: 'Back', next: 'root' },
    ],
  },
  sent_off: {
    text: 'Off you go! You can always come back here and press P to talk to me again.',
    choices: [
      { label: 'Where to next?', next: 'map' },
      { label: 'Bye for now', action: { type: 'close' } },
    ],
  },

  /* --- How-to ---------------------------------------------------------- */
  howto: {
    text: 'Which feature do you want to learn about?',
    choices: [
      { label: 'Explore a career', next: 'howto_explore' },
      { label: 'Skill assessment', next: 'howto_assess' },
      { label: 'Job matching', next: 'howto_match' },
      { label: 'Learning roadmap', next: 'howto_roadmap' },
      { label: 'Back', next: 'root' },
    ],
  },
  howto_explore: {
    text: 'Type a role and a location, then start the research. Plotos will ask one clarifying question if your role is too broad. You will get a profile page with six dimensions and a coverage count.',
    choices: [
      { label: 'Next: assessment', next: 'howto_assess' },
      { label: 'Back', next: 'howto' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  howto_assess: {
    text: 'The assessment asks about your current skill levels. Answer honestly: it uses this to separate skills you are missing from skills it simply could not confirm.',
    choices: [
      { label: 'Next: job matching', next: 'howto_match' },
      { label: 'Back', next: 'howto' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  howto_match: {
    text: 'Your match score blends required and preferred skills with your confirmed levels. A low score is not a rejection, it just shows where the gaps are. Watch for the "unconfirmed" banner.',
    choices: [
      { label: 'Next: roadmap', next: 'howto_roadmap' },
      { label: 'Back', next: 'howto' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  howto_roadmap: {
    text: 'Pick one skill gap and Plotos builds a Duolingo-style skill tree with steps, resources and a coach rationale. You can skip the intake to get the simpler plan.',
    choices: [
      { label: 'Back', next: 'howto' },
      { label: 'Main menu', next: 'root' },
    ],
  },

  /* --- Career tips ----------------------------------------------------- */
  tips: {
    text: 'A few things I have picked up while floating around here. What do you need?',
    choices: [
      { label: 'Improve my CV', next: 'tips_cv' },
      { label: 'Prepare for an interview', next: 'tips_interview' },
      { label: 'Understand my skill gaps', next: 'tips_skillgap' },
      { label: 'Back', next: 'root' },
    ],
  },
  tips_cv: {
    text: 'Lead with outcomes, not duties. For each bullet, name the action, the tool and the result. Mirror the exact keywords the job post uses, but only where they are true.',
    choices: [
      { label: 'Interview tips', next: 'tips_interview' },
      { label: 'Back', next: 'tips' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  tips_interview: {
    text: 'Use the STAR pattern: Situation, Task, Action, Result. Keep one project story ready for every skill on your CV, and always end with the measurable result.',
    choices: [
      { label: 'Skill gap tips', next: 'tips_skillgap' },
      { label: 'Back', next: 'tips' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  tips_skillgap: {
    text: 'Do not chase every gap at once. Pick the one that appears in most of your target roles, build a small project with it, and put that project on your CV before moving to the next gap.',
    choices: [
      { label: 'Back', next: 'tips' },
      { label: 'Main menu', next: 'root' },
    ],
  },

  /* --- Lore ------------------------------------------------------------ */
  lore: {
    text: 'I am Otty, a small octopus who drifted in with the clouds one morning and decided to stay. I keep an eye on the Spawn Plaza and point visitors in the right direction.',
    choices: [
      { label: 'Tell me a fun fact', next: 'lore_fact' },
      { label: 'How do I talk to you?', next: 'lore_how' },
      { label: 'Back', next: 'root' },
    ],
  },
  lore_fact: {
    text: 'Octopuses have three hearts and blue blood. I use all three hearts to cheer for visitors who finish their roadmap.',
    choices: [
      { label: 'Back', next: 'lore' },
      { label: 'Main menu', next: 'root' },
    ],
  },
  lore_how: {
    text: 'Walk close to me and a little "P" hint appears. Press P to chat, click a choice or press its number, and press Esc whenever you want to float away.',
    choices: [
      { label: 'Back', next: 'lore' },
      { label: 'Main menu', next: 'root' },
    ],
  },

  /* --- Fallback -------------------------------------------------------- */
  fallback: {
    text: 'Hmm, I do not know that one yet. Let us start from the top.',
    choices: [
      { label: 'Main menu', next: 'root' },
    ],
  },
};

/* -------------------------------------------------------------------------
   Otty of the Hub — the concierge inside the Plotos Hub building.

   Same static tree format as the spawn Otty, but this one explains the
   assessment and offers Start (opens the existing Hub portal card) or Back.
   Actions understood by main.js: { type: 'portal', target: 'hub' }.
   ------------------------------------------------------------------------- */
export const HUB_DIALOG = {
  root: {
    text: "Welcome to Plotos Hub. This is where the full assessment runs: CV and curriculum in, ranked jobs and skill gaps out. Want me to walk you through it?",
    choices: [
      { label: 'What does the Hub do?', next: 'features' },
      { label: 'What do I need to bring?', next: 'requirements' },
      { label: 'How long does it take?', next: 'duration' },
      { label: 'Is my data safe?', next: 'privacy' },
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', action: { type: 'close' } },
    ],
  },

  features: {
    text: 'Five steps: upload your CV, confirm the skills we extracted, rank real job ads, inspect the gaps, then build a roadmap for one skill. Explore Pavilion is separate if you only want to research a career.',
    choices: [
      { label: 'What do I need to bring?', next: 'requirements' },
      { label: 'How long does it take?', next: 'duration' },
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', next: 'root' },
    ],
  },

  requirements: {
    text: 'One CV as a PDF, 5 MB maximum. A curriculum PDF is optional but improves coverage accuracy. Scanned PDFs cannot be read, so export a text-based PDF if you can.',
    choices: [
      { label: 'How long does it take?', next: 'duration' },
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', next: 'root' },
    ],
  },

  duration: {
    text: 'Upload and confirmation take about a minute. The job search keeps running in the background, so you can walk around the campus while it works. I will message you when your results are ready.',
    choices: [
      { label: 'Where do I see the message?', next: 'messages' },
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', next: 'root' },
    ],
  },

  messages: {
    text: 'Open Messages in the navbar. When a search finishes, the badge lights up with only your results. Click it and I will teleport you back here to the Hub so you can step inside.',
    choices: [
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', next: 'root' },
    ],
  },

  privacy: {
    text: 'Files are parsed for this session only. You can delete the run at any time. Nothing is sent to recruiters, and no other visitor in the campus can see your results.',
    choices: [
      { label: 'Start assessment', action: { type: 'portal', target: 'hub' } },
      { label: 'Back', next: 'root' },
    ],
  },

  fallback: {
    text: 'Let us start from the top.',
    choices: [
      { label: 'Main menu', next: 'root' },
    ],
  },
};
