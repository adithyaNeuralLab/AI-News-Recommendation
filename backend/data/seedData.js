import { analyzeArticle } from "../utils/ai.js";
import {
  extractEntitiesRuleBased,
  extractTopicsAndSubtopics,
  resolveGeoFromArticle
} from "../services/entityService.js";
import { detectLanguage } from "../services/languageService.js";
import { REGIONAL_PUBLISHERS } from "./regionalFeeds.js";

export { REGIONAL_PUBLISHERS };

export const DEFAULT_PUBLISHERS = [
  {
    publisherId: "PUB-TECH",
    name: "Tech Chronicle",
    domain: "developer.mozilla.org",
    rssUrl: "https://hnrss.org/frontpage",
    category: "Technology",
    credibilityScore: 91,
    transparencyScore: 90,
    accuracyScore: 92,
    editorialNotes: "Peer-reviewed engineering & AI reporting.",
    followers: ["U101", "U104"]
  },
  {
    publisherId: "PUB-CLOUD",
    name: "Cloud Weekly",
    domain: "mongodb.com",
    rssUrl: "",
    category: "Technology",
    credibilityScore: 89,
    transparencyScore: 88,
    accuracyScore: 90,
    editorialNotes: "Enterprise cloud and database architecture coverage.",
    followers: ["U101"]
  },
  {
    publisherId: "PUB-SCI",
    name: "Science Daily",
    domain: "science.nasa.gov",
    rssUrl: "https://www.nasa.gov/rss/dyn/breaking_news.rss",
    category: "Science",
    credibilityScore: 94,
    transparencyScore: 93,
    accuracyScore: 95,
    editorialNotes: "Primary-source scientific journals and space agencies.",
    followers: ["U103"]
  },
  {
    publisherId: "PUB-BIZ",
    name: "Business Today",
    domain: "reuters.com",
    rssUrl: "",
    category: "Business",
    credibilityScore: 86,
    transparencyScore: 85,
    accuracyScore: 87,
    editorialNotes: "Global capital markets and startup venture news.",
    followers: ["U101", "U104"]
  },
  {
    publisherId: "PUB-SPORT",
    name: "Sports Express",
    domain: "espncricinfo.com",
    rssUrl: "",
    category: "Sports",
    credibilityScore: 84,
    transparencyScore: 82,
    accuracyScore: 85,
    editorialNotes: "Live tournament reporting and match analytics.",
    followers: ["U102"]
  },
  {
    publisherId: "PUB-HEALTH",
    name: "Medical Horizon",
    domain: "who.int",
    rssUrl: "",
    category: "Health",
    credibilityScore: 93,
    transparencyScore: 91,
    accuracyScore: 94,
    editorialNotes: "Clinical trial reviews and public health briefings.",
    followers: ["U103"]
  }
];

export const DEFAULT_USERS = [
  {
    userId: "U101",
    name: "Venkatesh",
    email: "venkatesh@example.com",
    role: "admin",
    interests: ["Technology", "AI", "Business"],
    experimentGroup: "B",
    onboarding: { completed: true, swipesCount: 10 },
    preferences: {
      preferredPublishers: ["Tech Chronicle", "Cloud Weekly"],
      blockedPublishers: [],
      blockedTopics: [],
      preferredLanguage: "en",
      dailyGoalArticles: 4,
      dailyGoalMinutes: 15,
      digestSchedule: "both",
      breakingAlerts: true,
      location: { country: "India", state: "Karnataka", city: "Bengaluru" }
    },
    gamification: {
      xp: 145,
      weeklyXp: 85,
      leagueTier: "Silver",
      leagueOptIn: true,
      displayAlias: "BengaluruReader",
      streakDays: 4,
      lastActiveDate: new Date().toISOString().slice(0, 10),
      totalReadSeconds: 420,
      badges: ["First Read", "Curator", "Deep Diver", "Consistent Reader", "Fact-Checker Apprentice"]
    }
  },
  {
    userId: "U102",
    name: "Rahul",
    email: "rahul@example.com",
    role: "reader",
    interests: ["Sports", "Technology"],
    experimentGroup: "A",
    onboarding: { completed: true, swipesCount: 10 },
    preferences: {
      preferredPublishers: ["Sports Express"],
      blockedPublishers: [],
      blockedTopics: [],
      preferredLanguage: "kn",
      dailyGoalArticles: 3,
      dailyGoalMinutes: 10,
      digestSchedule: "morning",
      breakingAlerts: true,
      location: { country: "India", state: "Karnataka", city: "Mysuru" }
    },
    gamification: {
      xp: 65,
      streakDays: 2,
      lastActiveDate: new Date().toISOString().slice(0, 10),
      totalReadSeconds: 190,
      badges: ["First Read", "Curator"]
    }
  },
  {
    userId: "U103",
    name: "Ananya",
    email: "ananya@example.com",
    role: "editor",
    interests: ["Science", "Health", "AI"],
    experimentGroup: "C",
    onboarding: { completed: true, swipesCount: 10 },
    preferences: {
      preferredPublishers: ["Science Daily", "Medical Horizon"],
      blockedPublishers: [],
      blockedTopics: [],
      preferredLanguage: "hi",
      dailyGoalArticles: 5,
      dailyGoalMinutes: 20,
      digestSchedule: "both",
      breakingAlerts: true,
      location: { country: "India", state: "Karnataka", city: "Bengaluru" }
    },
    gamification: {
      xp: 90,
      weeklyXp: 65,
      leagueTier: "Bronze",
      leagueOptIn: true,
      displayAlias: "ScienceScout",
      streakDays: 3,
      lastActiveDate: new Date().toISOString().slice(0, 10),
      totalReadSeconds: 310,
      badges: ["First Read", "Consistent Reader", "Polyglot Explorer"]
    }
  },
  {
    userId: "U104",
    name: "Arjun",
    email: "arjun@example.com",
    role: "reader",
    interests: ["Education", "Technology", "Business"],
    experimentGroup: "A",
    onboarding: { completed: false, swipesCount: 0 },
    preferences: {
      preferredPublishers: ["Tech Chronicle"],
      blockedPublishers: [],
      blockedTopics: [],
      preferredLanguage: "en",
      dailyGoalArticles: 3,
      dailyGoalMinutes: 10,
      digestSchedule: "evening",
      breakingAlerts: false
    },
    gamification: {
      xp: 35,
      streakDays: 1,
      lastActiveDate: new Date().toISOString().slice(0, 10),
      totalReadSeconds: 95,
      badges: ["Curator"]
    }
  }
];

function enrichSeedArticle(raw, corpus = []) {
  const analysis = analyzeArticle(raw.title, raw.description, {
    content: raw.content || "",
    url: raw.url,
    sourceCredibility: raw.sourceCredibility || 85
  });

  const detectedLang = raw.language || detectLanguage(`${raw.title} ${raw.description} ${raw.content || ""}`).language;
  const enrichedBase = {
    ...raw,
    language: detectedLang,
    category: raw.category || analysis.category,
    keywords: raw.keywords || analysis.keywords,
    readingTimeMinutes: analysis.readingTimeMinutes,
    sentiment: analysis.sentiment,
    emotion: analysis.emotion,
    summaries: analysis.summaries,
    credibility: analysis.credibility,
    bias: analysis.bias,
    isBreaking: raw.isBreaking ?? analysis.isBreaking,
    moderationStatus: "approved"
  };

  const entities = extractEntitiesRuleBased(enrichedBase);
  const { topics } = extractTopicsAndSubtopics(enrichedBase, corpus);
  const geo = resolveGeoFromArticle(enrichedBase);

  return {
    ...enrichedBase,
    entities,
    topics,
    geo
  };
}

export function buildSeedNews(now = Date.now()) {
  const hour = 3600000;
  const rawList = [
    {
      newsId: "N101",
      title: "Breaking: Next-Generation Open-Weight AI Models Accelerate Enterprise Automation",
      description: "Artificial intelligence and machine learning teams are deploying lightweight reasoning models for real-time software engineering and customer analytics. Benchmarks show 40% lower inference latency across edge clusters.",
      content: "Enterprise engineering groups report dramatic productivity gains after adopting quantized open-weight reasoning models. Security teams simultaneously emphasize strict input sanitization and isolated execution sandboxes.",
      author: "Priya Nair",
      category: "Technology",
      source: "Tech Chronicle",
      publisherId: "PUB-TECH",
      sourceCredibility: 91,
      url: "https://developer.mozilla.org/en-US/docs/Web/API",
      keywords: ["AI", "Machine Learning", "Software", "Automation"],
      clusterId: "CL-AI-ENTERPRISE",
      isBreaking: true,
      publishedAt: new Date(now - 1 * hour)
    },
    {
      newsId: "N113",
      title: "Enterprise AI Model Adoption Sparks Debate Over Inference Costs and Governance",
      description: "Business analysts warn that rapid deployment of open-weight AI models requires stronger audit trails and cost governance frameworks. Smaller startups benefit from lower hardware barriers.",
      content: "While engineering leaders celebrate faster automation cycles, finance officers and policy researchers urge organizations to monitor model drift and energy usage across cloud clusters.",
      author: "Rohan Deshmukh",
      category: "Business",
      source: "Business Today",
      publisherId: "PUB-BIZ",
      sourceCredibility: 86,
      url: "https://www.reuters.com/technology/",
      keywords: ["AI", "Business", "Governance", "Software"],
      clusterId: "CL-AI-ENTERPRISE",
      publishedAt: new Date(now - 0.5 * hour)
    },
    {
      newsId: "N102",
      title: "India Secures Thrilling Last-Over Victory in International Cricket Series",
      description: "Disciplined pace bowling and a composed middle-order partnership sealed a memorable cricket win in front of a packed stadium. Fans celebrated the decisive final-over yorker.",
      author: "Vikram Menon",
      category: "Sports",
      source: "Sports Express",
      publisherId: "PUB-SPORT",
      sourceCredibility: 84,
      url: "https://www.espncricinfo.com/",
      keywords: ["Cricket", "India", "Sports", "Tournament"],
      clusterId: "CL-CRICKET-WIN",
      publishedAt: new Date(now - 3 * hour)
    },
    {
      newsId: "N103",
      title: "Cloud-Native Vector Databases Reshape Modern Business Intelligence",
      description: "Organizations are combining MongoDB aggregation pipelines with semantic search to power personalized digital products at scale. Real-time analytics dashboards now update in milliseconds.",
      author: "Siddharth Rao",
      category: "Technology",
      source: "Cloud Weekly",
      publisherId: "PUB-CLOUD",
      sourceCredibility: 89,
      url: "https://www.mongodb.com/docs/",
      keywords: ["Cloud", "Technology", "Business", "MongoDB"],
      clusterId: "CL-CLOUD-VECTOR",
      publishedAt: new Date(now - 5 * hour)
    },
    {
      newsId: "N104",
      title: "Deep-Space Observatory Captures High-Resolution Exoplanet Atmosphere Data",
      description: "Astronomers announced new spectroscopy findings revealing water vapor signatures on a temperate rocky planet 120 light-years away. Follow-up observations are scheduled next quarter.",
      author: "Dr. Kavita Iyer",
      category: "Science",
      source: "Science Daily",
      publisherId: "PUB-SCI",
      sourceCredibility: 94,
      url: "https://science.nasa.gov/",
      keywords: ["Science", "Space", "Research", "Astronomy"],
      clusterId: "CL-EXOPLANET",
      publishedAt: new Date(now - 8 * hour)
    },
    {
      newsId: "N105",
      title: "Semiconductor Startups Attract Record Venture Capital Investment",
      description: "Investors are backing energy-efficient AI inference chips as global demand for edge computing hardware accelerates. Custom silicon designs cut data-center power draw.",
      author: "Neha Kulkarni",
      category: "Business",
      source: "Business Today",
      publisherId: "PUB-BIZ",
      sourceCredibility: 86,
      url: "https://www.reuters.com/business/",
      keywords: ["Business", "Startup", "Investment", "AI"],
      clusterId: "CL-CHIPS-VC",
      publishedAt: new Date(now - 10 * hour)
    },
    {
      newsId: "N106",
      title: "Interactive Coding Labs Transform University Computer Science Curricula",
      description: "Higher education institutions are adopting browser-based sandboxes and adaptive mentoring to help students master algorithms. Completion rates rose 22 percent across intro courses.",
      author: "Prof. Arvind Verma",
      category: "Education",
      source: "Tech Chronicle",
      publisherId: "PUB-TECH",
      sourceCredibility: 91,
      url: "https://ocw.mit.edu/",
      keywords: ["Education", "Student", "Learning", "Programming"],
      clusterId: "CL-EDTECH-LABS",
      publishedAt: new Date(now - 14 * hour)
    },
    {
      newsId: "N107",
      title: "Clinical Trials Show Encouraging Results for Preventive Cardiac Biomarkers",
      description: "Medical researchers report that early-detection blood panels paired with lifestyle coaching reduced cardiovascular risk by 28 percent. Multi-center validation studies continue.",
      author: "Dr. Meenakshi S",
      category: "Health",
      source: "Medical Horizon",
      publisherId: "PUB-HEALTH",
      sourceCredibility: 93,
      url: "https://www.who.int/news",
      keywords: ["Health", "Medical", "Research", "Healthcare"],
      clusterId: "CL-CARDIAC-TRIAL",
      publishedAt: new Date(now - 18 * hour)
    },
    {
      newsId: "N108",
      title: "Zero-Trust Cybersecurity Frameworks Become Mandatory for Fintech Platforms",
      description: "Security architects are enforcing hardware-backed passkeys, strict Content Security Policies, and automated dependency auditing. Regulators issued updated compliance timelines.",
      author: "Karan Malhotra",
      category: "Technology",
      source: "Tech Chronicle",
      publisherId: "PUB-TECH",
      sourceCredibility: 91,
      url: "https://owasp.org/",
      keywords: ["Cybersecurity", "Technology", "Finance", "Security"],
      clusterId: "CL-FINTECH-SEC",
      publishedAt: new Date(now - 22 * hour)
    },
    {
      newsId: "N109",
      title: "European Champions League Quarterfinals Deliver Tactical Masterclasses",
      description: "High-pressing football squads set new possession and expected-goals benchmarks during an intense midweek knockout round. Managers praised midfield adaptability.",
      author: "Liam O'Connor",
      category: "Sports",
      source: "Sports Express",
      publisherId: "PUB-SPORT",
      sourceCredibility: 84,
      url: "https://www.uefa.com/",
      keywords: ["Football", "Sports", "League", "Match"],
      clusterId: "CL-UCL-QF",
      publishedAt: new Date(now - 26 * hour)
    },
    {
      newsId: "N110",
      title: "Renewable Grid Storage Costs Drop 35% Following Sodium-Ion Breakthrough",
      description: "Clean-energy scientists demonstrated high-cycle sodium batteries suited for utility-scale solar and wind balancing. Pilot microgrids are already operational.",
      author: "Dr. Elena Rostova",
      category: "Science",
      source: "Science Daily",
      publisherId: "PUB-SCI",
      sourceCredibility: 94,
      url: "https://www.nature.com/",
      keywords: ["Science", "Climate", "Research", "Energy"],
      clusterId: "CL-SODIUM-GRID",
      publishedAt: new Date(now - 30 * hour)
    },
    {
      newsId: "N111",
      title: "Global Supply Chains Adopt Predictive Analytics to Reduce Logistics Delays",
      description: "Enterprise trade networks use machine learning demand forecasting to cut port congestion and inventory waste. Regional warehouses improved turnaround times.",
      author: "Anil Kapoor",
      category: "Business",
      source: "Cloud Weekly",
      publisherId: "PUB-CLOUD",
      sourceCredibility: 89,
      url: "https://www.ft.com/",
      keywords: ["Business", "Trade", "Market", "Data"],
      clusterId: "CL-SUPPLY-ML",
      publishedAt: new Date(now - 36 * hour)
    },
    {
      newsId: "N112",
      title: "Wearable Sleep & Recovery Sensors Gain Traction Among Endurance Athletes",
      description: "Sports medicine specialists evaluate how heart-rate variability tracking helps prevent overtraining injuries. Coaches integrate recovery scores into daily training.",
      author: "Dr. Sneha Patil",
      category: "Health",
      source: "Medical Horizon",
      publisherId: "PUB-HEALTH",
      sourceCredibility: 93,
      url: "https://www.nih.gov/news-events",
      keywords: ["Health", "Fitness", "Sports", "Treatment"],
      clusterId: "CL-WEARABLE-SLEEP",
      publishedAt: new Date(now - 42 * hour)
    },
    {
      newsId: "N114",
      title: "Bengaluru Metro & IISc Launch AI Traffic Analytics Corridor in Karnataka",
      description: "BMRCL and IISc researchers unveiled real-time commuter routing across Bengaluru ahead of the Bengaluru Tech Summit. Early pilots cut peak transit wait times by 18 percent.",
      content: "Urban mobility planners in Bengaluru noted that integrating Namma Metro schedules with BMTC feeder buses improves daily reliability for Karnataka commuters.",
      author: "Deepak Kulkarni",
      category: "Technology",
      source: "Tech Chronicle",
      publisherId: "PUB-TECH",
      sourceCredibility: 91,
      url: "https://developer.mozilla.org/en-US/",
      keywords: ["Bengaluru", "AI", "Transit", "Karnataka"],
      clusterId: "CL-BLR-TRANSIT",
      publishedAt: new Date(now - 2 * hour)
    },
    {
      newsId: "N115",
      title: "Mysuru Expands Clean Electric Bus Fleet Ahead of Mysuru Dasara Festival",
      description: "Karnataka transport officials commissioned 120 zero-emission buses in Mysuru to ease festival traffic and cut urban emissions across heritage corridors.",
      content: "KSRTC engineers in Mysuru confirmed rapid charging depots will also support regional routes connecting Bengaluru and Mangaluru.",
      author: "Shreya Hegde",
      category: "Science",
      source: "Science Daily",
      publisherId: "PUB-SCI",
      sourceCredibility: 94,
      url: "https://science.nasa.gov/",
      keywords: ["Mysuru", "Energy", "Transit", "Karnataka"],
      clusterId: "CL-MYS-CLEAN-TRANSIT",
      publishedAt: new Date(now - 4 * hour)
    },
    {
      newsId: "N116",
      title: "Mangaluru Port & Hubballi Industrial Hub Sign Digital Logistics Pact",
      description: "Trade leaders in Mangaluru and Hubballi launched a unified freight tracking platform connecting coastal Karnataka ports with northern manufacturing clusters.",
      content: "Business analysts expect the Hubballi-Mangaluru corridor to speed up export turnaround times and attract new startup investment across Karnataka.",
      author: "Prashanth Bhat",
      category: "Business",
      source: "Business Today",
      publisherId: "PUB-BIZ",
      sourceCredibility: 86,
      url: "https://www.reuters.com/business/",
      keywords: ["Mangaluru", "Hubballi", "Logistics", "Karnataka"],
      clusterId: "CL-KAR-LOGISTICS",
      publishedAt: new Date(now - 6 * hour)
    },
    {
      newsId: "N117",
      title: "ಬೆಂಗಳೂರು ನಮ್ಮ ಮೆಟ್ರೋ ಮತ್ತು ಐಐಎಸ್ಸಿ ಎಐ ಸಂಚಾರ ವ್ಯವಸ್ಥೆ ಆರಂಭ",
      description: "ಕರ್ನಾಟಕದ ಬೆಂಗಳೂರು ನಗರದಲ್ಲಿ ನಮ್ಮ ಮೆಟ್ರೋ ಹಾಗೂ ಬಿಎಂಟಿಸಿ ಸಾರಿಗೆಗೆ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಸಂಚಾರ ವಿಶ್ಲೇಷಣೆ ಜಾರಿಯಾಗಿದೆ. ಪ್ರಯಾಣಿಕರ ಕಾಯುವ ಸಮಯ ಶೇ. 18 ರಷ್ಟು ಕಡಿಮೆಯಾಗಿದೆ.",
      content: "ಬೆಂಗಳೂರು ನಗರದ ದೈನಂದಿನ ಪ್ರಯಾಣಿಕರಿಗೆ ತಂತ್ರಜ್ಞಾನ ಆಧಾರಿತ ಸಾರಿಗೆ ಯೋಜನೆ ಹೊಸ ವೇಗ ನೀಡಿದೆ.",
      author: "ಮಂಜುನಾಥ್ ರಾವ್",
      category: "Technology",
      language: "kn",
      source: "Prajavani Kannada",
      publisherId: "PUB-KN-PRAJAVANI",
      sourceCredibility: 90,
      url: "https://www.prajavani.net/",
      keywords: ["Bengaluru", "ಬೆಂಗಳೂರು", "AI", "Metro", "Karnataka"],
      clusterId: "CL-BLR-TRANSIT",
      publishedAt: new Date(now - 2.2 * hour)
    },
    {
      newsId: "N118",
      title: "भारत में सौर ऊर्जा और सोडियम बैटरी भंडारण की लागत में बड़ी कमी",
      description: "वैज्ञानिकों ने नवीकरणीय ऊर्जा और सौर ग्रिड के लिए किफायती सोडियम बैटरी तकनीक का सफल परीक्षण किया है। इससे स्वच्छ ऊर्जा उत्पादन को बढ़ावा मिलेगा।",
      content: "भारत के प्रमुख अनुसंधान संस्थानों ने माइक्रोग्रिड परियोजनाओं में नई बैटरी प्रणाली लागू की है।",
      author: "अमित शर्मा",
      category: "Science",
      language: "hi",
      source: "Dainik Jagran Hindi",
      publisherId: "PUB-HI-JAGRAN",
      sourceCredibility: 86,
      url: "https://www.jagran.com/",
      keywords: ["India", "भारत", "Solar", "Energy", "Science"],
      clusterId: "CL-SODIUM-GRID",
      publishedAt: new Date(now - 5.5 * hour)
    },
    {
      newsId: "N119",
      title: "Video Briefing: How Modern Neural Networks & Open-Weight LLMs Work Under the Hood",
      description: "Visual deep-dive explaining transformer attention, local quantization, and why enterprises are adopting open-weight AI models for private reasoning workloads.",
      content: "This video explainer breaks down neural network layers, token embeddings, and latency trade-offs when running quantized models locally versus cloud APIs.",
      author: "Tech Chronicle Video Desk",
      category: "Technology",
      language: "en",
      source: "Tech Chronicle",
      publisherId: "PUB-TECH",
      sourceCredibility: 91,
      url: "https://www.youtube.com/watch?v=aircAruvnKk",
      keywords: ["AI", "Neural Networks", "Video", "Technology"],
      clusterId: "CL-AI-ENTERPRISE",
      media: {
        type: "video",
        videoProvider: "youtube",
        videoId: "aircAruvnKk",
        embedUrl: "https://www.youtube-nocookie.com/embed/aircAruvnKk?rel=0",
        channelId: "UCYO_jab_esuFRV4b17AJtAw",
        durationSeconds: 1153,
        transcript: "In this visual briefing we inspect how multi-layer neural networks transform input signals into structured semantic vectors. Modern quantized models compress weights into 4-bit integers so teams can run private inference on everyday laptops with minimal accuracy drop. We also examine why governance, audit logs, and retrieval-augmented grounding matter for production deployments.",
        transcriptSummary: "Visual walkthrough explaining how neural networks encode semantic meaning, how 4-bit quantization enables fast local inference, and why RAG grounding and audit governance are essential in production."
      },
      publishedAt: new Date(now - 1.4 * hour)
    }
  ];

  return rawList.map(raw => enrichSeedArticle(raw, rawList));
}

export function buildSeedInteractions(now = Date.now()) {
  const hour = 3600000;
  return [
    { userId: "U101", newsId: "N101", action: "read", durationSeconds: 140, experimentGroup: "B", timestamp: new Date(now - 0.8 * hour) },
    { userId: "U101", newsId: "N101", action: "like", durationSeconds: 0, experimentGroup: "B", timestamp: new Date(now - 0.7 * hour) },
    { userId: "U101", newsId: "N103", action: "bookmark", durationSeconds: 95, experimentGroup: "B", timestamp: new Date(now - 1.5 * hour) },
    { userId: "U101", newsId: "N105", action: "read", durationSeconds: 110, experimentGroup: "B", timestamp: new Date(now - 2 * hour) },
    { userId: "U102", newsId: "N102", action: "read", durationSeconds: 85, experimentGroup: "A", timestamp: new Date(now - 1.2 * hour) },
    { userId: "U102", newsId: "N102", action: "like", durationSeconds: 0, experimentGroup: "A", timestamp: new Date(now - 1.1 * hour) },
    { userId: "U102", newsId: "N109", action: "bookmark", durationSeconds: 60, experimentGroup: "A", timestamp: new Date(now - 3 * hour) },
    { userId: "U103", newsId: "N104", action: "read", durationSeconds: 160, experimentGroup: "B", timestamp: new Date(now - 2.5 * hour) },
    { userId: "U103", newsId: "N107", action: "like", durationSeconds: 0, experimentGroup: "B", timestamp: new Date(now - 4 * hour) },
    { userId: "U104", newsId: "N106", action: "bookmark", durationSeconds: 70, experimentGroup: "A", timestamp: new Date(now - 5 * hour) }
  ];
}

export function buildSeedComments() {
  return [
    {
      commentId: "CMT101",
      newsId: "N101",
      userId: "U101",
      userName: "Venkatesh",
      body: "Quantized open-weight models running locally with strict CSP boundaries are a huge win for privacy.",
      reactions: { insightful: 4, agree: 3, surprising: 1, concern: 0 }
    },
    {
      commentId: "CMT102",
      newsId: "N101",
      userId: "U103",
      userName: "Ananya",
      parentId: "CMT101",
      body: "Agreed — especially when paired with Business Today's point about governance and audit trails.",
      reactions: { insightful: 2, agree: 2, surprising: 0, concern: 0 }
    }
  ];
}

export function buildSeedNotifications() {
  return [
    {
      notificationId: "NTF101",
      userId: "*",
      type: "breaking",
      title: "Breaking: Next-Generation Open-Weight AI Models Accelerate Enterprise Automation",
      message: "Tech Chronicle & Business Today are both covering this story cluster. Click Compare Sources to inspect perspectives.",
      newsId: "N101"
    }
  ];
}
