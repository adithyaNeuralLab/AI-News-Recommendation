/**
 * Configurable native regional RSS publishers for Kannada, Hindi, Tamil, Telugu, Marathi, and Bengali.
 * Users can also add custom regional publishers via POST /api/v1/publishers.
 */
export const REGIONAL_PUBLISHERS = [
  {
    publisherId: "PUB-KN-PRAJAVANI",
    name: "Prajavani Kannada",
    domain: "prajavani.net",
    rssUrl: "https://www.prajavani.net/rss.xml",
    category: "General",
    language: "kn",
    credibilityScore: 90,
    reputation: 90,
    transparencyScore: 89,
    accuracyScore: 91,
    editorialNotes: "Leading Kannada daily covering Karnataka, Bengaluru, Mysuru, Mangaluru, and national news.",
    followers: ["U102"]
  },
  {
    publisherId: "PUB-HI-JAGRAN",
    name: "Dainik Jagran Hindi",
    domain: "jagran.com",
    rssUrl: "https://www.jagran.com/rss/news/national.xml",
    category: "General",
    language: "hi",
    credibilityScore: 86,
    reputation: 86,
    transparencyScore: 84,
    accuracyScore: 87,
    editorialNotes: "National and regional Hindi journalism across India.",
    followers: ["U103"]
  },
  {
    publisherId: "PUB-TA-DINAMALAR",
    name: "Dinamalar Tamil",
    domain: "dinamalar.com",
    rssUrl: "https://feeds.feedburner.com/dinamalar/Front_page_news",
    category: "General",
    language: "ta",
    credibilityScore: 85,
    reputation: 85,
    transparencyScore: 83,
    accuracyScore: 86,
    editorialNotes: "Regional Tamil daily covering Chennai, Tamil Nadu, technology, and sports.",
    followers: []
  },
  {
    publisherId: "PUB-TE-EENADU",
    name: "Eenadu Telugu",
    domain: "eenadu.net",
    rssUrl: "https://www.eenadu.net/rss/general.xml",
    category: "General",
    language: "te",
    credibilityScore: 88,
    reputation: 88,
    transparencyScore: 86,
    accuracyScore: 89,
    editorialNotes: "Telugu journalism covering Telangana, Andhra Pradesh, and Hyderabad.",
    followers: []
  },
  {
    publisherId: "PUB-MR-LOKSATTA",
    name: "Loksatta Marathi",
    domain: "loksatta.com",
    rssUrl: "https://www.loksatta.com/feed/",
    category: "General",
    language: "mr",
    credibilityScore: 89,
    reputation: 89,
    transparencyScore: 88,
    accuracyScore: 90,
    editorialNotes: "Marathi daily covering Maharashtra, Mumbai, Pune, and policy analysis.",
    followers: []
  },
  {
    publisherId: "PUB-BN-ANANDABAZAR",
    name: "Anandabazar Bengali",
    domain: "anandabazar.com",
    rssUrl: "https://www.anandabazar.com/rss/west-bengal",
    category: "General",
    language: "bn",
    credibilityScore: 88,
    reputation: 88,
    transparencyScore: 87,
    accuracyScore: 89,
    editorialNotes: "Bengali daily covering West Bengal, Kolkata, culture, and science.",
    followers: []
  }
];
