/* -------------------------------------------------------------------------
   Mira — Workspace guide. Static branching dialogue, no LLM, no network.

   Actions understood by the host (main.js):
     { type: 'teleport', target: 'explore' | 'hub' | ... }
     { type: 'open', page: '/account?capstone=1' }
     { type: 'close' }
   ------------------------------------------------------------------------- */

export const MIRA_NPC = {
  name: 'Mira',
  title: 'Workspace Guide',
  portrait: '💎',
};

export const MIRA_DIALOG = {
  root: {
    text: "Welcome to your Workspace. This is where your assessment becomes real work: projects, proof and a submitted capstone. What do you want to know?",
    choices: [
      { label: 'What is this place?', next: 'about' },
      { label: 'Explain the Project Stations', next: 'stations' },
      { label: 'Where do I submit proof?', next: 'proof' },
      { label: 'Do you want to submit your capstone now?', next: 'capstone_offer' },
      { label: 'Take me to Explore', action: { type: 'teleport', target: 'explore' } },
      { label: 'Not now', action: { type: 'close' } },
    ],
  },

  about: {
    text: 'The Workspace turns one assessment into an action plan. Your confirmed skills, market gaps and saved roadmaps live here, and every project you finish becomes evidence that closes a gap.',
    choices: [
      { label: 'What are the stations for?', next: 'stations' },
      { label: 'Back', next: 'root' },
    ],
  },

  stations: {
    text: 'Four Project Stations, one job each. Station projects are the fastest way to turn a missing skill into proof: pick the station that matches your top gap, build the smallest working deliverable, then link it as evidence.',
    choices: [
      { label: 'Where do I submit it?', next: 'proof' },
      { label: 'Back', next: 'root' },
    ],
  },

  proof: {
    text: 'Use the Submission Podium by the entrance. Paste a public link (repo, notebook, write-up) and the reviewer checks that the evidence actually shows the skill instead of just claiming it.',
    choices: [
      { label: 'Submit your capstone now?', next: 'capstone_offer' },
      { label: 'Back', next: 'root' },
    ],
  },

  capstone_offer: {
    text: 'Do you want to submit your capstone now? I can open the capstone review screen for your latest saved roadmap.',
    choices: [
      {
        label: 'Yes, open it now',
        action: { type: 'open', page: '/account?capstone=1' },
      },
      { label: 'Not now', next: 'root' },
    ],
  },

  fallback: {
    text: 'There is nothing I can open here yet. If your capstone is not showing, save a roadmap from the Roadmap page first, then come back and ask me again.',
    choices: [{ label: 'Back', next: 'root' }],
  },
};
