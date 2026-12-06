# MongoDB commands for demonstration/report

Run:

```javascript
use NewsRecommendationDB

show collections

db.users.find().pretty()

db.news.find().pretty()

db.interactions.find().pretty()

db.news.find({ category: "Technology" }).pretty()

db.news.find({ keywords: "AI" }).pretty()

db.news.find().sort({ publishedAt: -1 }).pretty()

db.interactions.find({ userId: "U101" }).pretty()
```

## Category aggregation

```javascript
db.news.aggregate([
  {
    $group: {
      _id: "$category",
      totalNews: { $sum: 1 }
    }
  },
  {
    $sort: { totalNews: -1 }
  }
])
```

## Popular articles

```javascript
db.interactions.aggregate([
  {
    $group: {
      _id: "$newsId",
      totalInteractions: { $sum: 1 }
    }
  },
  {
    $sort: { totalInteractions: -1 }
  }
])
```

## Recommendation API

Open in browser:

`http://localhost:5000/api/recommendations/U101`
