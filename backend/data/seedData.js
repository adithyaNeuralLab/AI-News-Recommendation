export const DEFAULT_USERS = [
  {
    userId: "U101",
    name: "Venkatesh",
    email: "venkatesh@example.com",
    interests: ["Technology", "AI", "Business"]
  },
  {
    userId: "U102",
    name: "Rahul",
    email: "rahul@example.com",
    interests: ["Sports", "Technology"]
  },
  {
    userId: "U103",
    name: "Ananya",
    email: "ananya@example.com",
    interests: ["Science", "Health", "AI"]
  },
  {
    userId: "U104",
    name: "Arjun",
    email: "arjun@example.com",
    interests: ["Education", "Technology", "Business"]
  }
];

export function buildSeedNews(now = Date.now()) {
  const hour = 3600000;
  return [
    {
      newsId: "N101",
      title: "Next-Generation Open-Weight AI Models Accelerate Enterprise Automation",
      description: "Artificial intelligence and machine learning teams are deploying lightweight reasoning models for real-time software engineering and customer analytics.",
      category: "Technology",
      source: "Tech Chronicle",
      url: "https://developer.mozilla.org/en-US/docs/Web/API",
      keywords: ["AI", "Machine Learning", "Software", "Automation"],
      readingTimeMinutes: 3,
      sentiment: "Positive",
      publishedAt: new Date(now - 1 * hour)
    },
    {
      newsId: "N102",
      title: "India Secures Thrilling Last-Over Victory in International Cricket Series",
      description: "Disciplined pace bowling and a composed middle-order partnership sealed a memorable cricket win in front of a packed stadium.",
      category: "Sports",
      source: "Sports Express",
      url: "https://www.espncricinfo.com/",
      keywords: ["Cricket", "India", "Sports", "Tournament"],
      readingTimeMinutes: 2,
      sentiment: "Positive",
      publishedAt: new Date(now - 3 * hour)
    },
    {
      newsId: "N103",
      title: "Cloud-Native Vector Databases Reshape Modern Business Intelligence",
      description: "Organizations are combining MongoDB aggregation pipelines with semantic search to power personalized digital products at scale.",
      category: "Technology",
      source: "Cloud Weekly",
      url: "https://www.mongodb.com/docs/",
      keywords: ["Cloud", "Technology", "Business", "MongoDB"],
      readingTimeMinutes: 4,
      sentiment: "Analytical",
      publishedAt: new Date(now - 5 * hour)
    },
    {
      newsId: "N104",
      title: "Deep-Space Observatory Captures High-Resolution Exoplanet Atmosphere Data",
      description: "Astronomers announced new spectroscopy findings revealing water vapor signatures on a temperate rocky planet 120 light-years away.",
      category: "Science",
      source: "Science Daily",
      url: "https://science.nasa.gov/",
      keywords: ["Science", "Space", "Research", "Astronomy"],
      readingTimeMinutes: 3,
      sentiment: "Analytical",
      publishedAt: new Date(now - 8 * hour)
    },
    {
      newsId: "N105",
      title: "Semiconductor Startups Attract Record Venture Capital Investment",
      description: "Investors are backing energy-efficient AI inference chips as global demand for edge computing hardware accelerates.",
      category: "Business",
      source: "Business Today",
      url: "https://www.reuters.com/business/",
      keywords: ["Business", "Startup", "Investment", "AI"],
      readingTimeMinutes: 3,
      sentiment: "Positive",
      publishedAt: new Date(now - 10 * hour)
    },
    {
      newsId: "N106",
      title: "Interactive Coding Labs Transform University Computer Science Curricula",
      description: "Higher education institutions are adopting browser-based sandboxes and adaptive mentoring to help students master algorithms.",
      category: "Education",
      source: "EduTech Review",
      url: "https://ocw.mit.edu/",
      keywords: ["Education", "Student", "Learning", "Programming"],
      readingTimeMinutes: 2,
      sentiment: "Positive",
      publishedAt: new Date(now - 14 * hour)
    },
    {
      newsId: "N107",
      title: "Clinical Trials Show Encouraging Results for Preventive Cardiac Biomarkers",
      description: "Medical researchers report that early-detection blood panels paired with lifestyle coaching reduced cardiovascular risk by 28 percent.",
      category: "Health",
      source: "Medical Horizon",
      url: "https://www.who.int/news",
      keywords: ["Health", "Medical", "Research", "Healthcare"],
      readingTimeMinutes: 4,
      sentiment: "Positive",
      publishedAt: new Date(now - 18 * hour)
    },
    {
      newsId: "N108",
      title: "Zero-Trust Cybersecurity Frameworks Become Mandatory for Fintech Platforms",
      description: "Security architects are enforcing hardware-backed passkeys, strict Content Security Policies, and automated dependency auditing.",
      category: "Technology",
      source: "InfoSec Digest",
      url: "https://owasp.org/",
      keywords: ["Cybersecurity", "Technology", "Finance", "Security"],
      readingTimeMinutes: 3,
      sentiment: "Analytical",
      publishedAt: new Date(now - 22 * hour)
    },
    {
      newsId: "N109",
      title: "European Champions League Quarterfinals Deliver Tactical Masterclasses",
      description: "High-pressing football squads set new possession and expected-goals benchmarks during an intense midweek knockout round.",
      category: "Sports",
      source: "Global Pitch",
      url: "https://www.uefa.com/",
      keywords: ["Football", "Sports", "League", "Match"],
      readingTimeMinutes: 2,
      sentiment: "Positive",
      publishedAt: new Date(now - 26 * hour)
    },
    {
      newsId: "N110",
      title: "Renewable Grid Storage Costs Drop 35% Following Sodium-Ion Breakthrough",
      description: "Clean-energy scientists demonstrated high-cycle sodium batteries suited for utility-scale solar and wind balancing.",
      category: "Science",
      source: "Nature Energy Wire",
      url: "https://www.nature.com/",
      keywords: ["Science", "Climate", "Research", "Energy"],
      readingTimeMinutes: 3,
      sentiment: "Positive",
      publishedAt: new Date(now - 30 * hour)
    },
    {
      newsId: "N111",
      title: "Global Supply Chains Adopt Predictive Analytics to Reduce Logistics Delays",
      description: "Enterprise trade networks use machine learning demand forecasting to cut port congestion and inventory waste.",
      category: "Business",
      source: "Market Pulse",
      url: "https://www.ft.com/",
      keywords: ["Business", "Trade", "Market", "Data"],
      readingTimeMinutes: 3,
      sentiment: "Analytical",
      publishedAt: new Date(now - 36 * hour)
    },
    {
      newsId: "N112",
      title: "Wearable Sleep & Recovery Sensors Gain Traction Among Endurance Athletes",
      description: "Sports medicine specialists evaluate how heart-rate variability tracking helps prevent overtraining injuries.",
      category: "Health",
      source: "Wellness Journal",
      url: "https://www.nih.gov/news-events",
      keywords: ["Health", "Fitness", "Sports", "Treatment"],
      readingTimeMinutes: 2,
      sentiment: "Analytical",
      publishedAt: new Date(now - 42 * hour)
    }
  ];
}

export function buildSeedInteractions(now = Date.now()) {
  const hour = 3600000;
  return [
    { userId: "U101", newsId: "N101", action: "read", timestamp: new Date(now - 0.8 * hour) },
    { userId: "U101", newsId: "N101", action: "like", timestamp: new Date(now - 0.7 * hour) },
    { userId: "U101", newsId: "N103", action: "bookmark", timestamp: new Date(now - 1.5 * hour) },
    { userId: "U101", newsId: "N105", action: "read", timestamp: new Date(now - 2 * hour) },
    { userId: "U102", newsId: "N102", action: "read", timestamp: new Date(now - 1.2 * hour) },
    { userId: "U102", newsId: "N102", action: "like", timestamp: new Date(now - 1.1 * hour) },
    { userId: "U102", newsId: "N109", action: "bookmark", timestamp: new Date(now - 3 * hour) },
    { userId: "U103", newsId: "N104", action: "read", timestamp: new Date(now - 2.5 * hour) },
    { userId: "U103", newsId: "N107", action: "like", timestamp: new Date(now - 4 * hour) },
    { userId: "U104", newsId: "N106", action: "bookmark", timestamp: new Date(now - 5 * hour) }
  ];
}
