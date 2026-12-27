# AI NewsHub — Production Deployment Guide

## 1. One-Click PaaS Deployments

### Render (`render.yaml`)
1. Connect your GitHub repository in the Render Dashboard → **New → Blueprint**.
2. Render automatically provisions the `ai-newshub` Docker Web Service (with `/healthz` health checks) and the `ai-newshub-redis` instance.
3. Supply `MONGODB_URI` (MongoDB Atlas URI) in the prompt; `SESSION_SECRET` is auto-generated securely.

### Railway (`railway.json`)
1. Click **New Project → Deploy from GitHub Repo** and select this repository.
2. Railway detects `railway.json` + `Dockerfile` and configures `/healthz`.
3. Add a **MongoDB** plugin (or paste MongoDB Atlas `MONGODB_URI`) and optional **Redis** plugin (`REDIS_URL`).

---

## 2. Kubernetes Deployment (`k8s/`)

```bash
# 1. Create real secrets from template (never commit k8s/secret.yaml)
cp k8s/secret.example.yaml k8s/secret.yaml
# Edit k8s/secret.yaml with production MONGODB_URI, REDIS_URL, SESSION_SECRET

# 2. Apply ConfigMap, Secret, Deployment (3 replicas), Service, HPA & Ingress
kubectl apply -f k8s/configmap.yaml
kubectl apply -f k8s/secret.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl apply -f k8s/hpa.yaml
kubectl apply -f k8s/ingress.yaml

# 3. Verify liveness, readiness, and Prometheus scraping
kubectl rollout status deployment/ainewshub
kubectl get pods -l app=ainewshub
```

---

## 3. MongoDB Atlas Setup Notes

1. **Cluster & Network Access**: Create an M10+ (or M0 Free Tier for staging) cluster in MongoDB Atlas, configure a dedicated database user (`readWrite` on `news_recommendation`), and allowlist your Kubernetes/Render NAT egress IPs (or configure VPC Peering / PrivateLink).
2. **Connection String**:
   ```text
   MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/news_recommendation?retryWrites=true&w=majority&maxPoolSize=30
   ```
3. **Optional Atlas `$vectorSearch` Index**: To offload semantic search from in-memory cosine similarity to MongoDB Atlas Vector Search, create a Search Index named `news_embedding_index` on collection `news` with:
   ```json
   {
     "fields": [
       { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" },
       { "type": "filter", "path": "category" },
       { "type": "filter", "path": "language" },
       { "type": "filter", "path": "moderationStatus" }
     ]
   }
   ```
   Then set `ATLAS_VECTOR_INDEX=news_embedding_index` in your environment.
4. **Indexes & Query Verification**: Run `cd backend && npm run db:explain` after initial seeding to confirm compound, text, and partial indexes use `IXSCAN`.

---

## 4. Backup & Verified Restore Runbook

```bash
cd backend
# Create a SHA-256 verified backup (prunes snapshots older than BACKUP_RETENTION_DAYS & optionally uploads to S3)
npm run backup

# Dry-run verification (checks JSON integrity, SHA-256 checksum & planned counts without touching MongoDB)
npm run restore -- backups/ainewshub-backup-<timestamp>.json --dry-run

# Apply verified restore (idempotent upsert)
npm run restore -- backups/ainewshub-backup-<timestamp>.json --apply
```
