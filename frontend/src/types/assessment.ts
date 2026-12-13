import type { SelectedPdfFile } from "../components/PdfDropzone";

export type StudyStatus = "studying" | "graduated";
export type StudyYear = `Year ${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;

export interface IntakePayload {
  cvFile: SelectedPdfFile | null;
  studyStatus: StudyStatus;
  studyYear: StudyYear;
  curriculumFile: SelectedPdfFile | null;
  targetRole: string;
  locationPreference?: string;
}

export type SkillLevel = "Beginner" | "Intermediate" | "Advanced";
export type EvidenceType = "CV mention" | "Project evidence" | "Self-assessed";
export type ConfidenceLevel = "Low" | "Medium" | "High";

export interface SkillItem {
  id: string;
  name: string;
  level: SkillLevel;
  evidenceType: EvidenceType;
  confirmed: boolean;
  linkedProjectId?: string;
  evidenceNote: string;
}

export interface ProfileEntry {
  id: string;
  title: string;
  subtitle: string;
  detail: string;
}

export interface CourseItem {
  id: string;
  courseName: string;
  year: StudyYear | null;
  sourcePage?: string | null;
}

export type PostingValidationStatus =
  | "Static sample"
  | "Verified active"
  | "Expired"
  | "Inaccessible"
  | "Unverifiable / Snippet only"
  | "Unverifiable / Expired"
  | "Unverifiable / Saved fallback";
// Open label: any discipline or user-defined role family is accepted.
export type RoleFamily = string;

export interface CompanyProfile {
  tagline: string;
  industry: string;
  size: string;
  headquarters: string;
  website?: string;
  about: string;
  highlights: string[];
  accentBg: string;
  accentText: string;
}

export interface JobHighlightSection {
  title: string;
  items: string[];
}

export interface JobApplyOption {
  title: string;
  link: string;
}

export interface CoachingAdvice {
  focus: string;
  action: string;
  why: string;
  evidence: string;
}

export interface Coaching {
  headline: string;
  advice: CoachingAdvice[];
  nextProject?: string;
  warnings?: string[];
  focusSkills?: string[];
  llm?: boolean;
}

export type RequirementEvidenceStatus = "matched" | "unconfirmed" | "missing";

export interface RequirementEvidence {
  skill: string;
  requirementType: string;
  status: RequirementEvidenceStatus;
  userLevel?: string | null;
  evidenceType?: string | null;
  evidenceNote?: string | null;
  confidence?: string | null;
}

export interface JobPostingItem {
  id: string;
  roleFamily: RoleFamily;
  title: string;
  company: string;
  companyLogoUrl?: string;
  employmentType?: string;
  workMode?: "On-site" | "Hybrid" | "Remote";
  salaryRange?: string;
  postedAgo?: string;
  highlights?: string[];
  jobHighlights?: JobHighlightSection[];
  applyOptions?: JobApplyOption[];
  companyProfile?: CompanyProfile;
  location: string;
  searchLocation?: string;
  source: string;
  dateFound: string;
  postingDate?: string;
  description?: string;
  originalUrl: string;
  matchScore: number;
  validationStatus: PostingValidationStatus;
  fromSavedRun?: boolean;
  matchedSkills: string[];
  missingSkills: string[];
  unconfirmedSkills: string[];
  experienceNote: string;
  evidenceLevel?: "full" | "partial" | "minimal";
  sourceEngine?: string;
  companyRating?: number | null;
  platformTags?: string[];
  retrievedAt?: string;
  isOlder?: boolean;
  requirementEvidence?: RequirementEvidence[];
}

export type MarketSkillStatus =
  | "matched"
  | "prove"
  | "learn"
  | "scheduled"
  | "unclear";

export interface MarketSkillStat {
  skill: string;
  demandPct: number;
  listingCount: number;
  status: MarketSkillStatus;
  requirementType?: "required" | "preferred" | string;
  requiredCount?: number;
  preferredCount?: number;
}

export interface SearchTelemetry {
  enginesCalled?: string[];
  creditsUsed?: number;
  latencyMs?: number;
  budgetTier?: string;
  monthlyUsed?: number;
  monthlyBudget?: number;
  cacheHit?: boolean;
  searchMode?: "standard" | "freelance";
  freelanceSuggested?: boolean;
  duplicatesRemoved?: number;
  countsByEvidence?: Record<string, number>;
}

export interface MarketSnapshotMeta {
  roleFamily: RoleFamily;
  roleLabel: string;
  totalListings: number;
  analyzedListings?: number;
  source: string;
  period: string;
  scope?: string;
  byFixture?: boolean;
  validatorConfidence?: string;
  validatorWarnings?: string[];
  searchTelemetry?: SearchTelemetry;
  stats: MarketSkillStat[];
}

export const LOW_SAMPLE_THRESHOLD = 30;

export const MARKET_SNAPSHOTS: Record<string, MarketSnapshotMeta> = {
  "ai-ml": {
    roleFamily: "ai-ml",
    roleLabel: "Junior AI / ML Engineer",
    totalListings: 41,
    source: "Illustrative sample statistics (not live market data)",
    period: "Nov 2026",
    stats: [
      { skill: "Python", demandPct: 90, listingCount: 37, status: "matched" },
      { skill: "SQL", demandPct: 62, listingCount: 25, status: "prove" },
      { skill: "FastAPI / REST APIs", demandPct: 54, listingCount: 22, status: "learn" },
      { skill: "Docker", demandPct: 49, listingCount: 20, status: "scheduled" },
      { skill: "Cloud Basics", demandPct: 31, listingCount: 13, status: "unclear" },
    ],
  },
  "data-analyst": {
    roleFamily: "data-analyst",
    roleLabel: "Junior Data Analyst",
    totalListings: 34,
    source: "Illustrative sample statistics (not live market data)",
    period: "Nov 2026",
    stats: [
      { skill: "SQL", demandPct: 88, listingCount: 30, status: "prove" },
      { skill: "Excel", demandPct: 74, listingCount: 25, status: "learn" },
      { skill: "Power BI", demandPct: 65, listingCount: 22, status: "learn" },
      { skill: "Python", demandPct: 56, listingCount: 19, status: "matched" },
      { skill: "A/B Testing", demandPct: 44, listingCount: 15, status: "learn" },
    ],
  },
};

export function getMarketSnapshot(roleFamily: RoleFamily): MarketSnapshotMeta {
  const snapshot = MARKET_SNAPSHOTS[roleFamily];
  if (snapshot) return snapshot;
  return {
    roleFamily,
    roleLabel: roleFamily
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase()),
    totalListings: 0,
    source: "Live search",
    period: "",
    stats: [],
  };
}

// Backwards-compatible aliases used by the preview components.
export const INITIAL_MARKET_SNAPSHOT = MARKET_SNAPSHOTS["ai-ml"];
export const INITIAL_MARKET_STATS = INITIAL_MARKET_SNAPSHOT.stats;

export const INITIAL_RANKED_JOBS: JobPostingItem[] = [
  {
    id: "job-1",
    roleFamily: "ai-ml",
    title: "Junior AI / ML Engineer",
    company: "Axiata Digital Labs",
    location: "Kuala Lumpur",
    employmentType: "Full time",
    workMode: "Hybrid",
    salaryRange: "RM 4,500 – RM 6,200 / month",
    postedAgo: "1d ago",
    highlights: ["Hybrid 3-2 arrangement", "Dedicated ML mentorship", "Cloud & API upskilling budget"],
    companyProfile: {
      tagline: "Digital innovation & AI engineering hub across ASEAN",
      industry: "Telecommunications & Enterprise AI",
      size: "500 – 1,000 employees",
      headquarters: "KL Sentral, Kuala Lumpur",
      about: "Illustrative sample company profile. Builds data platforms, NLP assistants, and cloud-native enterprise services for regional telecom and fintech teams.",
      highlights: ["Structured junior onboarding", "Cross-functional AI squads", "Medical & flexible benefits"],
      accentBg: "#EEF2FF",
      accentText: "#3730A3",
    },
    source: "Static sample",
    dateFound: "02 Dec 2026",
    originalUrl: "",
    matchScore: 76,
    validationStatus: "Static sample",
    matchedSkills: ["Python", "Scikit-learn", "Data Visualization"],
    missingSkills: ["FastAPI", "Docker", "Cloud Deployment Basics"],
    unconfirmedSkills: ["SQL"],
    experienceNote: "0 to 1 year · Bachelor's in Computing or related field",
  },
  {
    id: "job-2",
    roleFamily: "ai-ml",
    title: "AI Engineering Intern",
    company: "Carsome Tech",
    location: "Petaling Jaya",
    employmentType: "Internship",
    workMode: "Hybrid",
    salaryRange: "RM 1,500 – RM 2,000 / month",
    postedAgo: "17h ago",
    highlights: ["Conversion path to full-time", "Production pricing & vision models", "Weekly engineering demos"],
    companyProfile: {
      tagline: "Applied machine learning for automotive commerce",
      industry: "E-Commerce & Mobility Tech",
      size: "1,000+ employees",
      headquarters: "Mutiara Damansara, Petaling Jaya",
      about: "Illustrative sample company profile. Uses computer vision and pricing models to power vehicle inspection, valuation, and marketplace recommendations.",
      highlights: ["Hands-on production datasets", "Mentor paired per intern", "Flexible hybrid schedule"],
      accentBg: "#ECFDF5",
      accentText: "#059669",
    },
    source: "Static sample",
    dateFound: "02 Dec 2026",
    originalUrl: "",
    matchScore: 71,
    validationStatus: "Static sample",
    matchedSkills: ["Python", "Scikit-learn"],
    missingSkills: ["PyTorch Serving", "REST API Testing"],
    unconfirmedSkills: ["SQL"],
    experienceNote: "Current undergraduate · Final or penultimate year",
  },
  {
    id: "job-3",
    roleFamily: "data-analyst",
    title: "Junior Data Analyst",
    company: "Grab",
    location: "Petaling Jaya",
    employmentType: "Full time",
    workMode: "Hybrid",
    salaryRange: "RM 4,800 – RM 6,500 / month",
    postedAgo: "2d ago",
    highlights: ["High-scale marketplace analytics", "Experimentation & A/B testing", "Learning stipend"],
    companyProfile: {
      tagline: "Everyday superapp data & marketplace analytics",
      industry: "Consumer Tech & Mobility",
      size: "5,000+ employees",
      headquarters: "Petaling Jaya, Selangor",
      about: "Illustrative sample company profile. Analytics teams partner with product and operations to optimize marketplace supply, merchant growth, and user retention.",
      highlights: ["Data-driven product culture", "Regional analytics community", "Wellness & transport credits"],
      accentBg: "#ECFDF5",
      accentText: "#047857",
    },
    source: "Static sample",
    dateFound: "29 Nov 2026",
    originalUrl: "",
    matchScore: 64,
    validationStatus: "Static sample",
    matchedSkills: ["Python", "Data Visualization"],
    missingSkills: ["Power BI", "A/B Testing"],
    unconfirmedSkills: ["SQL"],
    experienceNote: "0 to 2 years · Strong analytical portfolio",
  },
  {
    id: "job-4",
    roleFamily: "ai-ml",
    title: "Machine Learning Associate",
    company: "Legacy Tech Portal",
    location: "Kuala Lumpur",
    employmentType: "Full time",
    workMode: "On-site",
    salaryRange: "RM 4,200 – RM 5,800 / month",
    postedAgo: "4d ago",
    highlights: ["Model lifecycle & MLOps", "Structured code reviews", "Career progression framework"],
    companyProfile: {
      tagline: "Enterprise ML tooling & workflow automation",
      industry: "Enterprise Software",
      size: "200 – 500 employees",
      headquarters: "Bangsar South, Kuala Lumpur",
      about: "Illustrative sample company profile. Focuses on reproducible ML pipelines, experiment tracking, and containerized model deployment for regional clients.",
      highlights: ["End-to-end MLOps exposure", "Certification reimbursement", "Collaborative engineering team"],
      accentBg: "#F1F5F9",
      accentText: "#334155",
    },
    source: "Static sample",
    dateFound: "14 Nov 2026",
    originalUrl: "",
    matchScore: 68,
    validationStatus: "Static sample",
    matchedSkills: ["Python", "Scikit-learn"],
    missingSkills: ["Kubernetes", "MLflow"],
    unconfirmedSkills: [],
    experienceNote: "Illustrative role requirements; not a live vacancy",
  },
];

export function deriveSkillConfidence(
  skill: Pick<SkillItem, "evidenceType" | "confirmed" | "linkedProjectId">,
): ConfidenceLevel {
  if (skill.evidenceType === "Project evidence" && skill.linkedProjectId) return "High";
  if (skill.confirmed || skill.evidenceType === "Self-assessed") return "Medium";
  return "Low";
}

export function computeJobMatch(
  job: JobPostingItem,
  confirmedSkills: SkillItem[],
): JobPostingItem {
  const allReqs = [...job.matchedSkills, ...job.unconfirmedSkills, ...job.missingSkills];
  if (allReqs.length === 0) return job;

  const matchedSkills: string[] = [];
  const unconfirmedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const req of allReqs) {
    const found = confirmedSkills.find(
      (s) => s.name.trim().toLowerCase() === req.trim().toLowerCase(),
    );
    if (!found) {
      missingSkills.push(req);
    } else {
      const conf = deriveSkillConfidence(found);
      if (conf === "Low") {
        unconfirmedSkills.push(req);
      } else {
        matchedSkills.push(req);
      }
    }
  }

  const score = Math.round(
    ((matchedSkills.length + unconfirmedSkills.length * 0.4) / allReqs.length) * 100,
  );

  return {
    ...job,
    matchedSkills,
    unconfirmedSkills,
    missingSkills,
    matchScore: score,
  };
}

export const INITIAL_PARSED_SKILLS: SkillItem[] = [
  {
    id: "sk-1",
    name: "Python",
    level: "Intermediate",
    evidenceType: "Project evidence",
    confirmed: true,
    linkedProjectId: "proj-1",
    evidenceNote: "Student Attrition Classifier · Python, Pandas, Scikit-learn",
  },
  {
    id: "sk-2",
    name: "SQL",
    level: "Beginner",
    evidenceType: "CV mention",
    confirmed: false,
    evidenceNote: '"SQL" listed under Technical Skills. No project attached yet.',
  },
  {
    id: "sk-3",
    name: "Scikit-learn",
    level: "Intermediate",
    evidenceType: "Project evidence",
    confirmed: true,
    linkedProjectId: "proj-1",
    evidenceNote: "Student Attrition Classifier · model training and evaluation",
  },
  {
    id: "sk-4",
    name: "Data Visualization",
    level: "Beginner",
    evidenceType: "Self-assessed",
    confirmed: false,
    evidenceNote: "No supporting course or project found in the uploaded files.",
  },
];

export const INITIAL_EDUCATION: ProfileEntry[] = [
  {
    id: "edu-1",
    title: "BSc (Hons) Computer Science & AI",
    subtitle: "Expected Graduation: 2027",
    detail: "Relevant focus: Algorithms, Database Systems, Machine Learning",
  },
];

export const INITIAL_PROJECTS: ProfileEntry[] = [
  {
    id: "proj-1",
    title: "Student Attrition Classifier",
    subtitle: "Python · Scikit-learn · Pandas",
    detail: "Trained and evaluated a classification model on tabular academic records.",
  },
];

export const INITIAL_EXPERIENCE: ProfileEntry[] = [
  {
    id: "exp-1",
    title: "Peer Lab Assistant (Part-time)",
    subtitle: "2025 – Present",
    detail: "Assisted first-year students with Python debugging and introductory SQL queries.",
  },
];

export const INITIAL_COURSES: CourseItem[] = [
  { id: "crs-1", courseName: "Programming Practice", year: "Year 1" },
  { id: "crs-2", courseName: "Data Structures", year: "Year 2" },
  { id: "crs-3", courseName: "Principles of Database Systems", year: "Year 3" },
  { id: "crs-4", courseName: "Introduction to Cloud Computing", year: "Year 3" },
  { id: "crs-5", courseName: "MLOps & Model Deployment", year: "Year 4" },
];

// Explore types
export type SourceTier = 1 | 2 | 3 | 4;
export type DimensionId = "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7";
export type DimensionStatus = "ok" | "partial" | "not_found" | "error" | "queued";
export type ConfidenceRating = "high" | "medium" | "low";

export interface ExploreInputPayload {
  query: string;
  location: string;
  specialization?: string;
  mode: "quick";
}

export interface Fact {
  factId: string;
  dimension: DimensionId;
  claim: string;
  valueNum?: [number, number] | null;
  valueText?: string | null;
  unit?: string;
  period?: string;
  seniority?: string;
  year?: number;
  geography: string;
  sourceUrl: string;
  sourceDomain: string;
  sourceTier: SourceTier;
  quote: string;
  retrievedAt: string;
}

export interface SkillDemandItem {
  skill: string;
  demandPct: number;
  listingCount: number;
  sourceQuote?: string;
}

export interface PayBand {
  label: string;
  min: number;
  max: number;
  currency: string;
  sourceCount: number;
}

export type D6EvidenceStatus =
  | "SUPPORTED"
  | "LIMITED_EVIDENCE"
  | "CONFLICTING_EVIDENCE"
  | "INSUFFICIENT_EVIDENCE";

export interface D6Source {
  id: string;
  title: string;
  domain: string;
  url: string;
  supporting_excerpt: string;
  retrieved_at: string;
  published_at?: string | null;
  source_tier?: number;
}

export interface D6ChallengeItem {
  id: string;
  title: string;
  description: string;
  why_it_occurs?: string;
  impact?: string;
  claim_type: "FACT";
  evidence_status: D6EvidenceStatus;
  source_ids: string[];
}

export interface D6TradeOffItem {
  id: string;
  title: string;
  description: string;
  why_it_occurs?: string;
  implication?: string;
  claim_type: "FACT";
  evidence_status: D6EvidenceStatus;
  source_ids: string[];
}

export interface D6RiskItem {
  id: string;
  title: string;
  description: string;
  implication?: string;
  claim_type: "FACT";
  evidence_status: D6EvidenceStatus;
  source_ids: string[];
}

export interface D6CareerFitItem {
  description: string;
  basis: string[];
  claim_type: "INTERPRETATION";
}

export interface D6CareerFit {
  may_thrive: D6CareerFitItem[];
  may_find_challenging: D6CareerFitItem[];
}

export interface D6RealityPayload {
  occupation: string;
  location: string;
  dimension: "D6";
  title: string;
  subtitle: string;
  overall_evidence_status: D6EvidenceStatus;
  challenges: D6ChallengeItem[];
  trade_offs: D6TradeOffItem[];
  risks_and_responsibilities: D6RiskItem[];
  career_fit: D6CareerFit;
  sources: D6Source[];
  generated_at: string;
  cached?: boolean;
  warnings?: string[];
}

export interface DimensionResult {
  id: DimensionId;
  status: DimensionStatus;
  summary?: string;
  confidence?: ConfidenceRating;
  facts: Fact[];
  range?: PayBand[] | null;
  skillDemand?: { n: number; source: string; searchDate: string; items: SkillDemandItem[]; genericOmitted?: number };
  d6Reality?: D6RealityPayload | null;
}

export interface ExploreProfileResponse {
  exploreId: string;
  status?: string;
  role: string;
  location: string;
  mode: "quick";
  coverage: { found: number; total: number; missing: DimensionId[] };
  dimensions: DimensionResult[];
  computed?: { skillDemand?: Record<string, unknown> };
  warnings: string[];
}

export interface ExploreClarificationResponse {
  status: "needs_clarification";
  options: Array<{ label: string; specialization: string }>;
}

export interface ExploreRunStart {
  exploreId: string;
  runToken: string;
  reused?: boolean;
}

export interface BackendGapItem {
  gapId?: string | null;
  skill: string;
  currentLevel: string;
  targetLevel: string;
  gapSize?: number;
  priority: "High" | "Medium" | "Low";
  priorityScore?: number;
  priorityReason?: string;
  gapType: "prove" | "learn" | "scheduled" | "unclear";
  requirementType?: "Required" | "Preferred" | string;
  requirementKind?: "skill" | "tool" | "credential" | "license" | "experience" | "language" | "soft_skill" | string;
  demandPct?: number | null;
  demandCitation: string;
  coverage?: string | null;
  coverageConfidence?: string | null;
  coverageReason?: string | null;
  courseName?: string | null;
  courseYear?: string | null;
}

export interface BackendGapsResponse {
  jobId: string;
  jobTitle: string;
  company: string;
  matchScore: number;
  gaps: BackendGapItem[];
  /** True while course coverage is the quick estimate and the refined result is still loading. */
  coverageProvisional?: boolean;
  counts: Record<string, number>;
  evidenced?: Array<{
    skill: string;
    level: string;
    evidenceType: string;
    confidence: string;
    note?: string;
  }>;
  validator?: { confidence?: string; warnings?: string[] };
  sample?: {
    total?: number;
    n?: number;
    provider?: string;
    source?: string;
    searchedAt?: string;
    period?: string;
    scope?: string;
    roleLabel?: string;
  };
}

export interface ReassessSummary {
  summary: string;
  newPostings: Array<{ id: string; title: string; company: string; url: string }>;
  promotedSkills: string[];
  searchedAt?: string;
}

export type LearnerGoal = "pass_interview" | "portfolio" | "close_gap" | "exploring";
export type LearningStyle = "video" | "docs" | "hands_on" | "interactive";

export interface LearnerContext {
  goal?: LearnerGoal | null;
  learningStyle?: LearningStyle[];
  hoursPerWeek?: number | null;
  targetDate?: string | null;
  freeOnly?: boolean;
  focusNote?: string;
}

export interface LearnerPreferences {
  learningStyle: LearningStyle[];
  freeOnly: boolean;
}

export interface RoadmapLink {
  id?: string;
  title: string;
  url: string;
  provider?: string | null;
  level?: string | null;
  cost?: string | null;
  kind?: string | null;
  source?: string | null;
  duration?: string | null;
  lastChecked?: string | null;
  checked?: boolean;
}

export interface RoadmapStepItem {
  id: string;
  gapId?: string | null;
  prerequisiteGapId?: string | null;
  orderIndex?: number;
  phase: string;          // step title (used as the group label)
  tag: string;            // "Learn" | "Build" | "Prove"
  title: string;
  topic: string;
  exercise?: string;
  milestone: string;
  taskType?: string;
  isPrerequisite?: boolean;
  status: string;
  currentLevel?: string | null;
  targetLevel?: string | null;
  priority?: string | null;
  curriculumStatus?: string | null;
  objective?: string;     // carries the step tag for display compatibility
  advice: string;
  estDuration?: string | null;
  estHours: number;
  estimateSource: string;
  evidenceLink?: string | null;
  note?: string;
  findMoreUsed?: boolean;
  resourceNote?: string;
  suggestedSearch?: string;
  isCapstone: boolean;
  links: RoadmapLink[];
}

// Backwards-compatible alias: a step is a single roadmap task.
export type RoadmapTaskItem = RoadmapStepItem;

export interface SkillRoadmapState {
  id: string;
  saved: boolean;
  version?: number;
  jobId: string;
  jobTitle: string;
  company: string;
  skillName: string;
  currentLevel: string;
  targetLevel: string;
  priority: string;
  demandCitation: string;
  coverage?: string | null;
  summary: string;
  fitNote?: string;
  changeNote?: string;
  totalHours: number;
  hoursPerWeek?: number | null;
  targetDate?: string | null;
  estimateSource: string;
  source: string;
  confidence?: string;
  warnings?: string[];
  steps: RoadmapStepItem[];
  capstoneReview?: Record<string, unknown> | null;
  learnerContext?: LearnerContext | null;
  rawDraft?: Record<string, unknown>;
}
