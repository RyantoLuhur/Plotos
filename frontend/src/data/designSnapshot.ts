// Auto-exported anonymized snapshot of the latest Intake -> Roadmap run for offline UI/design editing.
import type { CourseItem, IntakePayload, JobPostingItem, MarketSnapshotMeta, ProfileEntry, SkillItem } from "../types/assessment";

export interface DesignSnapshot {
  cvName: string;
  intakeData: IntakePayload;
  education: ProfileEntry[];
  skills: SkillItem[];
  courses: CourseItem[];
  jobs: JobPostingItem[];
  selectedJobId: string;
  defaultRoadmapSkill: string;
  market: MarketSnapshotMeta;
}

export const DESIGN_SNAPSHOT: DesignSnapshot = {
  "cvName": "Alex Chen (Design Snapshot)",
  "intakeData": {
    "cvFile": null,
    "studyStatus": "studying",
    "studyYear": "Year 1",
    "curriculumFile": null,
    "targetRole": "Process Engineer",
    "locationPreference": "Indonesia"
  },
  "education": [
    {
      "id": "edu-snapshot-1",
      "title": "Bachelor of Engineering in Artificial Intelligence (Honours)",
      "subtitle": "Xiamen University Malaysia",
      "detail": "Bachelor of Engineering in Artificial Intelligence (Honours) · Xiamen University Malaysia · 2025 – Expected 2029; GPA 3.97/4.00; currently Year 2"
    }
  ],
  "skills": [
    {
      "id": "b83c24b381da42daafeee0d3fa432d48",
      "name": "Adaptability",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under interpersonal skills"
    },
    {
      "id": "6a7bd50acdc348d489b676b811618573",
      "name": "CSS",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under technical skills"
    },
    {
      "id": "d7f70f75556a4f3baa1dec4553ef80a3",
      "name": "Chinese",
      "level": "Intermediate",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed as intermediate"
    },
    {
      "id": "9e0264150baf477da715b61e7b96bd02",
      "name": "Communication",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under interpersonal skills"
    },
    {
      "id": "91fcd79ee41447219de2874bd527a89c",
      "name": "Cross-department Coordination",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under interpersonal skills"
    },
    {
      "id": "ce29a589dc134e75a83612cd256fe7a0",
      "name": "English",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "IELTS 7.0"
    },
    {
      "id": "6e295b1fd0184bc0a16a42271b94a803",
      "name": "HTML",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under technical skills"
    },
    {
      "id": "23b91d582b414ec68259f7de189d6a78",
      "name": "Hokkien",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under languages"
    },
    {
      "id": "63b2a630408143f98b671efe54163297",
      "name": "Indonesian",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Native"
    },
    {
      "id": "bba430efbba9471c924d05e0fed2f02f",
      "name": "JavaScript",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Front-end web development"
    },
    {
      "id": "8175ac3f6b8d452cb14e64fcc2ba7f44",
      "name": "Teamwork",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under interpersonal skills"
    },
    {
      "id": "4c0c2c46e70f4ef596b289da222b2a71",
      "name": "Web Design",
      "level": "Beginner",
      "evidenceType": "CV mention",
      "confirmed": false,
      "evidenceNote": "Listed under technical skills"
    }
  ],
  "courses": [
    {
      "id": "2c6f077a25004ee69b93b86266aaa7fd",
      "courseName": "Calculus",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "a6579428e9474c4aa75ff020c9d518d2",
      "courseName": "Introduction to Intelligence Application",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "5755c91dfab5422abacc2c2749e21629",
      "courseName": "Linear Algebra",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "a95e1f44fe5b48b0beca710bdabd4e54",
      "courseName": "Principles of Artificial Intelligence",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "2f3aabfb23614745b55ab6f7b411af2b",
      "courseName": "Probability and Statistics",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "d2122263823d4de7b1994a97e80d255d",
      "courseName": "Programming Language C",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "5b2eb2800cac428bbce05c8d858aa396",
      "courseName": "Python and Tensorflow Programming",
      "year": "Year 1",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "ef2a5375561f47b2a0d209b376f59cc0",
      "courseName": "Applied Machine Learning",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "90185951c4c343baacd1d036c19e52a8",
      "courseName": "Computer Vision and Robotics",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "e5496e0e409a47bfa5f87c8165f2a9ce",
      "courseName": "Data Structures",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "66d00a35a01b4b64be2deef63f722a75",
      "courseName": "Design and Analysis of Algorithms",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "4d7b574a0c6b4ec9878094340b658bd6",
      "courseName": "Discrete Mathematics",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "9111f183bc1546a9831c6205b120cfe1",
      "courseName": "Matrix Analysis and Application",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "4a863809df224fc7ae17e10194d913a2",
      "courseName": "Methods and Applications of Deep Learning",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "a2bfa7c434b74bb19e221ca2aa7dd2c9",
      "courseName": "Natural Language Processing",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "adf3ebea87eb40c59abae52f17723646",
      "courseName": "Object-Oriented Programming-C++",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "e411a06adebf47d7ac0249230df981ea",
      "courseName": "Object-Oriented Programming-Java",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "4b866bcd52f0462e80ec36a06fe22b48",
      "courseName": "Principles of Computer Composition",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "30cf969efa8f4787a348790da889fa9a",
      "courseName": "Principles of Operating Systems",
      "year": "Year 2",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "84869b4e364745b88fc87212526f9fac",
      "courseName": "Advanced Issues of Artificial Intelligence (Computer Vision)",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "e0a29f61f4584a68800097269ea1406d",
      "courseName": "Advanced Issues of Artificial Intelligence (Natural Language Processing)",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "948ef0cdb68a4ac79481bb4b231e8131",
      "courseName": "Advanced Machine Learning",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "958260645e434bdf9f0ba6547e5ade57",
      "courseName": "Big Data Analytics",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "a5a06787ac804a8498fd8c45367b752e",
      "courseName": "Compiler Principles",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "3cdc16eb84e04631bb18bd172f358a60",
      "courseName": "Computational Cognitive Science",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "8be52569c29d461290125d3d0eac5241",
      "courseName": "Computer Architecture",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "6c173932aa1c450d966287b69fdae6a7",
      "courseName": "Computer Graphics",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "527d9cd2c84340f9a2b225466af7fff3",
      "courseName": "Computer Networks and Communication",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "0d3246b2f61740678c9c4aceaae05362",
      "courseName": "Deep Reinforcement Learning and Control",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "cda79ce511f6438bbfc388cbe1711900",
      "courseName": "Information Security",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "aaf46b79d37842fa98a7f574db053fc1",
      "courseName": "Numerical Methods",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "45cb43d00ad84312af308a6c833b4d35",
      "courseName": "Robot Kinematics and Dynamics",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "4a5775882c474573ac44d897c9852bf9",
      "courseName": "Statistical Learning",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "1e27ad952ece480585badb89096fabc7",
      "courseName": "Technology and Application of Internet of Things",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "45fbca225f1f47479fb72c3d3afea474",
      "courseName": "Thesis I",
      "year": "Year 3",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "7061d866923d43b5a5e0b86ef973b6ef",
      "courseName": "Advanced Data Analysis",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "4519099f6d38489ea5e24a170f53858f",
      "courseName": "Industrial Training",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "24db1eeee0a54fc9a01928780a8578f6",
      "courseName": "Planning Techniques for Robotics",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "044abc722d9740b9b2fa36188d39c077",
      "courseName": "Principles of Database Systems",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "f577b51948574f3196cde31727589d82",
      "courseName": "Software Architecture and Development Environment",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "21a729435a8a481492005364b9a7e4b5",
      "courseName": "Strategic Reasoning for AI",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    },
    {
      "id": "ff0ee87f593746269c83e0a8efbf0a5e",
      "courseName": "Thesis II",
      "year": "Year 4",
      "sourcePage": "Bachelor of Engineering in Artificial Intelligence (Honours).pdf (2p)"
    }
  ],
  "jobs": [
    {
      "id": "28c253f0f49c469d92ed9ca8cc081732",
      "roleFamily": "process-engineer",
      "title": "Process Engineer",
      "company": "Bangtalent",
      "location": "Indonesia",
      "searchLocation": "Indonesia",
      "employmentType": "Full-time",
      "workMode": "On-site",
      "postedAgo": "3 days ago",
      "source": "bangtalent.id (live search)",
      "dateFound": "2026-12-05",
      "postingDate": undefined,
      "description": "Develop, configure, and optimize industrial processes from inception through startup and certification. Assess and evaluate production processes by taking accurate measurements and interpreting data.\n\nDesign and implement innovative processes, systems, and solutions to enhance production rates and output quality. Manage the introduction of new products and processes into the production environment for mass production.\n\nMaintain and reduce production costs and time constraints to ensure efficient operations. Perform risk assessments to identify potential failures in the production process through PFMEA/DFMEA, review design for manufacturability (ease of assembly), conduct 2D and 3D CAD reviews, develop BOMs, assembly chronology, and prepare standard work instructions.",
      "jobHighlights": [
        {
          "title": "Qualifications",
          "items": [
            "Diploma or Bachelor degree in Mechanical, Industrial, or Process Engineering",
            "Proficiency in CAD/CAM tools (SolidWorks or Onshape) for 2D/3D design reviews",
            "Experience with PFMEA/DFMEA risk assessment and statistical process data analysis",
            "Strong analytical problem-solving skills and English proficiency"
          ]
        },
        {
          "title": "Responsibilities",
          "items": [
            "Develop, configure, and optimize industrial manufacturing processes from pilot through mass production",
            "Perform PFMEA/DFMEA risk assessments and Design for Manufacturability (DFM) reviews",
            "Prepare Bill of Materials (BOM), assembly chronology, and standard work instructions",
            "Monitor production metrics to reduce cycle time and manufacturing cost"
          ]
        },
        {
          "title": "Benefits",
          "items": [
            "Hands-on end-to-end New Product Introduction (NPI) ownership",
            "Cross-functional engineering collaboration across manufacturing and QA teams"
          ]
        }
      ],
      "applyOptions": [
        {
          "title": "Bangtalent",
          "link": "https://bangtalent.id/pekerjaan/eksternal/25f77feb-55c1-4fd8-94d8-968bc2d8e200"
        },
        {
          "title": "Google Jobs",
          "link": "https://bangtalent.id/pekerjaan/eksternal/25f77feb-55c1-4fd8-94d8-968bc2d8e200"
        }
      ],
      "originalUrl": "https://bangtalent.id/pekerjaan/eksternal/25f77feb-55c1-4fd8-94d8-968bc2d8e200",
      "matchScore": 17,
      "validationStatus": "Verified active",
      "matchedSkills": [],
      "missingSkills": [
        "CAD/CAM",
        "English Language Proficiency",
        "Mechanical or Industrial Engineering Diploma",
        "PFMEA/DFMEA Risk Assessment",
        "Problem-Solving and Analytical Skills",
        "SolidWorks or Onshape",
        "Teamwork and Cross-functional Collaboration"
      ],
      "unconfirmedSkills": [
        "New Product Development",
        "Process Engineering Software",
        "Process Simulation and Manufacturing Improvement Methods",
        "Process Standards and Health-Safety Regulations",
        "Statistical Data Analysis"
      ],
      "experienceNote": "Saved from your latest live run for offline design editing."
    },
    {
      "id": "dbfa01c2b9bd4738ba485f079d2144cf",
      "roleFamily": "process-engineer",
      "title": "Lowongan Kerja Midea Indonesia: Process Engineer",
      "company": "Midea Indonesia (via Ikara)",
      "location": "Karawang Timur, Indonesia",
      "searchLocation": "Indonesia",
      "employmentType": "Full-time",
      "workMode": "On-site",
      "postedAgo": "5 days ago",
      "source": "www.ikara.or.id (live search)",
      "dateFound": "2026-12-05",
      "postingDate": undefined,
      "description": "Process Engineer placement at Midea Indonesia manufacturing facility in Karawang Timur.\n\nResponsible for supporting refrigerator and home appliance production lines, optimizing assembly workflows, and coordinating between R&D and plant operations.\n\nCandidates should hold an engineering degree in Chemical Engineering, Refrigeration & Air Conditioning, or related discipline, with internship or plant production experience and strong coordination skills.",
      "jobHighlights": [
        {
          "title": "Qualifications",
          "items": [
            "Degree in Chemical Engineering or Refrigeration & Air Conditioning",
            "Prior engineering internship or home appliance production experience",
            "English and Mandarin communication proficiency",
            "Willingness to work on-site in Karawang Timur"
          ]
        },
        {
          "title": "Responsibilities",
          "items": [
            "Support daily production engineering operations and assembly quality checks",
            "Coordinate process improvements across engineering and production teams"
          ]
        }
      ],
      "applyOptions": [
        {
          "title": "Ikara",
          "link": "https://www.ikara.or.id/2025/07/lowongan-kerja-midea-indonesia-process.html"
        }
      ],
      "originalUrl": "https://www.ikara.or.id/2025/07/lowongan-kerja-midea-indonesia-process.html",
      "matchScore": 12,
      "validationStatus": "Verified active",
      "matchedSkills": [],
      "missingSkills": [
        "Chemical Engineering or Refrigeration & Air Conditioning Degree",
        "Engineering Internship Experience",
        "English Language Proficiency",
        "Mandarin Language Proficiency",
        "Refrigerator/Home Appliance Production Experience"
      ],
      "unconfirmedSkills": [
        "Communication and Coordination Skills",
        "Willingness to Work in Karawang Timur"
      ],
      "experienceNote": "Saved from your latest live run for offline design editing."
    },
    {
      "id": "bc7ade1310f145b19b9e49ea1125c5bb",
      "roleFamily": "chemical-engineer",
      "title": "Job Application for Chemical and Materials Engineering Internship",
      "company": "Kairospower",
      "location": "Indonesia",
      "searchLocation": "Indonesia",
      "source": "job-boards.greenhouse.io (live search)",
      "dateFound": "2026-12-05",
      "postingDate": undefined,
      "description": "Job Application for Chemical and Materials Engineering Internship - Summer 2027 at Kairos Power Back to jobs Chemical and Materials Engineering Internship - Summer 2027 Alameda, CA, Albuquerque, NM or Oak Ridge, TN Apply Company Overview Kairos Power is a new nuclear energy technology and engineering company whose mission is to enable the world’s transition to clean energy, with the ultimate goal to dramatically improve people’s quality of life while protecting the environment. This goal will be accomplished through the commercialization of the fluoride-salt-cooled, high-temperature reactor (FHR) that can be deployed with robust safety, affordable costs, and flexible operation to accommodate the expansion of variable renewables. Please note: This is a pipeline posting for anticipated Summe",
      "originalUrl": "https://job-boards.greenhouse.io/kairospower/jobs/6122803004",
      "matchScore": 10,
      "validationStatus": "Verified active",
      "matchedSkills": [],
      "missingSkills": [
        "Cross-functional collaboration",
        "Enrolled in Chemical Engineering or Related Degree",
        "Equipment Troubleshooting and Calibration",
        "Hands-on Technical Experience",
        "Laboratory Documentation",
        "Presentation skills"
      ],
      "unconfirmedSkills": [
        "Experimental Design and Data Analysis",
        "Process Design and Development"
      ],
      "experienceNote": "Saved from your latest live run for offline design editing."
    },
    {
      "id": "edba9a747af74f99b5ed7f7fc526be89",
      "roleFamily": "process-engineer",
      "title": "Process Engineer, Industrial",
      "company": "PT Bimatekno Karyatama Konsultan",
      "location": "Gresik, East Java, Indonesia",
      "searchLocation": "Indonesia",
      "source": "beca.wd105.myworkdayjobs.com (live search)",
      "dateFound": "2026-12-05",
      "postingDate": "2026-12-04",
      "description": "Job Type: Fixed Term (Fixed Term) The opportunity We are seeking an experienced Process Engineer to join Beca’s site-based Engineering Support Services team in Gresik on a 6 month fixed term contract. The Process Engineer will provide practical engineering support for plant investigations, operational improvements, modifications and project activities. Working within a multidisciplinary team, the role will help define engineering problems, evaluate options, develop process-engineering deliverables and coordinate solutions with PT Freeport Indonesia’s site stakeholders and other engineering disciplines. This position requires an engineer who is comfortable working in an operating industrial environment and who can convert site requirements into clear, safe and practical engineering solution",
      "originalUrl": "https://beca.wd105.myworkdayjobs.com/en-US/Beca/job/Process-Engineer_JR102440",
      "matchScore": 10,
      "validationStatus": "Verified active",
      "matchedSkills": [],
      "missingSkills": [
        "Bahasa Indonesia Language Proficiency",
        "Brownfield Plant Modification Experience",
        "Chemical/Process Engineering Degree",
        "English Language Proficiency",
        "Industrial/Mining Process Plant Experience",
        "PFD and P&ID Development",
        "Problem-Solving and Analytical Skills",
        "Process Engineering Experience",
        "Technical Writing and Documentation"
      ],
      "unconfirmedSkills": [
        "Process Controls and Instrumentation",
        "Process Safety and Risk Management",
        "Stakeholder Communication"
      ],
      "experienceNote": "Saved from your latest live run for offline design editing."
    },
    {
      "id": "3d00478927814b4ba65fa10d44f76688",
      "roleFamily": "process-engineer",
      "title": "Process Engineer - Bilingual",
      "company": "Greif Packaging LLC",
      "location": "La Porte-TX-10700 Strang Rd, United States of America",
      "searchLocation": "Indonesia",
      "source": "greif.wd5.myworkdayjobs.com (live search)",
      "dateFound": "2026-12-05",
      "postingDate": "2026-10-03",
      "description": ": Process Engineer II Schedule: Monday through Friday | 6:00 AM – 2:00 PM Bilingual English/Spanish Required - Candidates must be bilingual in English and Spanish and able to communicate effectively in both languages within a manufacturing environment. Job Summary Greif is seeking a bilingual Process Engineer II to help optimize the interconnected systems, equipment, and processes that support our manufacturing operation. This role uses engineering expertise, data analysis, and hands-on problem solving to improve process performance, reliability, quality, and cost effectiveness. This is an ideal opportunity for an engineer who enjoys being close to the manufacturing process, investigating problems, conducting trials, and turning technical findings into practical improvements. What You’ll D",
      "originalUrl": "https://greif.wd5.myworkdayjobs.com/en-US/Greif/job/Process-Engineer_035613",
      "matchScore": 7,
      "validationStatus": "Verified active",
      "matchedSkills": [],
      "missingSkills": [
        "Engineering Degree",
        "English Language Proficiency",
        "Lean Manufacturing and Continuous Improvement",
        "Manufacturing Engineering Experience",
        "Manufacturing Processes and Industrial Instrumentation",
        "Problem-Solving and Analytical Skills",
        "Project Management",
        "Spanish Language Proficiency",
        "Steel Manufacturing Experience",
        "Travel Availability"
      ],
      "unconfirmedSkills": [
        "Process Troubleshooting",
        "Technical Communication"
      ],
      "experienceNote": "Saved from your latest live run for offline design editing."
    }
  ],
  "selectedJobId": "28c253f0f49c469d92ed9ca8cc081732",
  "defaultRoadmapSkill": "CAD/CAM",
  "market": {
    "roleFamily": "process-engineer",
    "roleLabel": "Process Engineer",
    "totalListings": 5,
    "source": "Tavily live search (Design Snapshot)",
    "period": "2026-12-05",
    "scope": "Indonesia",
    "byFixture": false,
    "validatorConfidence": "Medium",
    "validatorWarnings": [
      "Offline Design Mode active — showing your saved snapshot data without calling live APIs."
    ],
    "stats": [
      {
        "skill": "English Language Proficiency",
        "demandPct": 80,
        "listingCount": 4,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Problem-Solving and Analytical Skills",
        "demandPct": 60,
        "listingCount": 3,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Bahasa Indonesia Language Proficiency",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Brownfield Plant Modification Experience",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "CAD/CAM",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Chemical Engineering or Refrigeration & Air Conditioning Degree",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Chemical/Process Engineering Degree",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Communication and Coordination Skills",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Cross-functional collaboration",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Engineering Degree",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Engineering Internship Experience",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Enrolled in Chemical Engineering or Related Degree",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Equipment Troubleshooting and Calibration",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      },
      {
        "skill": "Experimental Design and Data Analysis",
        "demandPct": 20,
        "listingCount": 1,
        "status": "learn",
        "requirementType": "required"
      }
    ]
  }
};
