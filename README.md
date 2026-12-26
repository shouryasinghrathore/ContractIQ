# ContractIQ — Evidence-Based RAG Application

ContractIQ is a NestJS API for ingesting text and PDFs, searching contract clauses, and answering questions with citations that link back to the evidence. Each account owns a private collection of documents.

## Architecture

```mermaid
flowchart LR
    Client --> API["NestJS API · JWT and limits"]
    API --> Auth["Registration and login"]
    Auth --> Mongo["MongoDB · users, documents, chunks, checkpoints"]
    API --> Ingest["Parse PDF/text and split by page"]
    Ingest --> Mongo
    Ingest --> Gemini["Gemini embeddings"]
    Gemini --> Pinecone["Pinecone · BM25 text and dense vectors · namespace per owner"]
    Ingest --> Pinecone
    API --> Search["Retrieval · semantic, keyword, hybrid"]
    Search --> Pinecone
    Search --> Gemini
    Search --> Evidence["Mongo-authorized chunks · reciprocal rank fusion"]
    Mongo --> Evidence
    Evidence --> RAG["Token-budgeted context and citation validation"]
    RAG --> Generation["LLM provider · per-request fallback"]
    Generation --> Groq["Groq · primary"]
    Generation -. "transient failure only" .-> Backup["Optional compatible LLM"]
```

The stack is Node.js 24, TypeScript, NestJS, Next.js, MongoDB, Pinecone Starter, Gemini, Groq, LangChain.js, Zod, Jest and Swagger. Pinecone ranks text with BM25 and supports semantic retrieval over dense vectors from Gemini. MongoDB is authoritative for ownership and content. The API resolves Pinecone matches to the owner's active MongoDB chunks. Hybrid search runs both Pinecone rankings concurrently and combines them with reciprocal rank fusion, summing `1 / (k + rank)` for each result. RAG verifies that citations quote evidence included in the prompt. [Pinecone full-text search](https://docs.pinecone.io/guides/search/full-text-search)

## Installation

The repository contains two Node.js 24 apps with separate dependencies and environment files. The NestJS API, its tests and its evaluation runner live in `backend/`. The Next.js workspace lives in `frontend/`.

### NestJS API

1. From the repository root, select Node.js 24 with `nvm use` if you use nvm. Run `cd backend`, then `npm ci`. Copy `.env.example` to `.env` if the backend has no `.env` yet.
2. In `backend/.env`, set `MONGODB_URI` to your Atlas connection string or the URI of a MongoDB instance you already run. Set `JWT_SECRET` using `openssl rand -hex 32` and keep the file private. Process environment variables take precedence over `.env`.
3. Add Gemini and Pinecone Starter keys for indexing and search, and a Groq free-tier key for answer generation. Create the Pinecone index below.
4. Run `npm run start:dev` and open `http://localhost:3001/docs`. If Atlas is unreachable, check the cluster status and the project's network access list.

To start without Gemini or Pinecone credentials, set `VECTOR_SEARCH_ENABLED=false` in `.env`. Authentication and document storage are available. Search returns 503, and indexing status reports `vector_search_disabled`. Once configured, set the flag to `true`, restart, and use **Retry indexing** for documents saved while search was disabled.

Create a **Pinecone document index** in the Starter project with a BM25 text field and a dense cosine field. Use AWS `us-east-1` and on-demand capacity. Run the example below from `backend/` using your `.env`.

```sh
node --env-file=.env --input-type=module <<'NODE'
import { Pinecone } from '@pinecone-database/pinecone';
const client = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
await client.indexes.create({
  name: process.env.PINECONE_INDEX,
  deployment: { deploymentType: 'managed', cloud: 'aws', region: 'us-east-1' },
  readCapacity: { mode: 'OnDemand' },
  schema: { fields: {
    text: { type: 'string', fullTextSearch: { language: 'en', stemming: true, stopWords: true } },
    embedding: { type: 'dense_vector', dimension: Number(process.env.EMBEDDING_DIMENSIONS ?? 768), metric: 'cosine' },
  } },
  tags: {
    contractiq_embedding_model: process.env.EMBEDDING_MODEL ?? 'gemini-embedding-001',
    contractiq_input_version: '1',
  },
  waitUntilReady: true,
});
NODE
```

Use the same fields and tags for an index created in the Pinecone console. If an older deployment already indexed documents into a legacy vector-only index, create a document index under a new name and re-ingest those documents. Preserve the legacy index for cleanup. [Pinecone index creation](https://docs.pinecone.io/reference/api/2026-10/control-plane/create_index)

### Next.js workspace

The frontend lives in `frontend/`. It uses Next.js, Tailwind, shadcn/ui, Lucide and Motion. With the API running locally on port 3001, use Node.js 24 and start the frontend in a second terminal.

```sh
cd frontend
npm ci
cp .env.example .env.local
npm run dev
```

Open `http://127.0.0.1:3002` and create an account or sign in with your existing ContractIQ credentials. If the backend uses a different port, update `CONTRACTIQ_API_URL` in `frontend/.env.local`. The Next.js server forwards allowed requests to NestJS and stores the JWT in an HttpOnly cookie. Keep provider keys in `backend/.env`. Set `CONTRACTIQ_SECURE_COOKIE=true` when serving the frontend over public HTTPS.

The workspace and both retrieval APIs default to hybrid search (Pinecone BM25 plus semantic search with reciprocal rank fusion). Change the method under **Advanced** in the composer, or explicitly set `CONTRACTIQ_DEFAULT_STRATEGY` to `keyword` or `semantic` to override the workspace default. Desktop shows the library, chat and sources together. Mobile switches between them with the workspace tabs. Chat history is kept in the open workspace session.

Run `npm run build` from `frontend/` to build it, then `npm start` to serve the production build on port 3002.

## Backend environment configuration

| Variable                                                        | Default or requirement                                                                                                                                          |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`                                                   | Required. A `mongodb://` URI or an Atlas `mongodb+srv://` URI.                                                                                                  |
| `MONGODB_DATABASE`                                              | `contractiq`. Use a dedicated database.                                                                                                                         |
| `JWT_SECRET`, `JWT_TTL_SECONDS`                                 | Secret required, at least 32 bytes. Lifetime defaults to 900 seconds, valid range 60–3600.                                                                      |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX` | Defaults are 60000 ms, 60 requests, and five authentication attempts per route and IP per window.                                                               |
| `HOST`, `PORT`, `SWAGGER_ENABLED`, `TRUST_PROXY`                | `.env.example` binds to loopback on port 3001. Swagger defaults to enabled in development. Set `TRUST_PROXY` to the trusted reverse proxy IP or CIDR if needed. |

| Environment variable              | Default                 | Valid values                                                                                          |
| --------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `DOCUMENT_CHUNK_SIZE`             | 1000                    | Positive integer                                                                                      |
| `DOCUMENT_CHUNK_OVERLAP`          | 200                     | Non-negative integer smaller than the chunk size                                                      |
| `VECTOR_SEARCH_ENABLED`           | true                    | Set to `false` to run without Gemini or Pinecone.                                                     |
| `GEMINI_API_KEY`                  | Required for vectors    | Gemini API key from a free-tier project                                                               |
| `EMBEDDING_MODEL`                 | `gemini-embedding-001`  | `gemini-embedding-001` or `gemini-embedding-2`                                                        |
| `EMBEDDING_DIMENSIONS`            | 768                     | Integer from 128 to 3072. Match the Pinecone index.                                                   |
| `EMBEDDING_BATCH_SIZE`            | 16                      | Integer from 1 to 100. This is an application limit.                                                  |
| `EMBEDDING_TIMEOUT_MS`            | 10000                   | Integer from 1 to 60000 per attempt                                                                   |
| `PINECONE_API_KEY`                | Required for vectors    | API key from a Starter project                                                                        |
| `PINECONE_INDEX`                  | Required for search     | Pinecone document index with full-text and dense cosine fields                                        |
| `RETRIEVAL_TOP_K`                 | 5                       | Default number of returned chunks, from 1 to 50                                                       |
| `RETRIEVAL_MIN_SCORE`             | Unset                   | Optional default cosine threshold, from -1 to 1                                                       |
| `RETRIEVAL_CANDIDATE_COUNT`       | 20                      | Candidates per branch for hybrid search, from 1 to 50 |
| `RETRIEVAL_RRF_CONSTANT`          | 60                      | Rank constant, from 1 to 1000                                                                         |
| `GROQ_API_KEY`                    | Required for generation | API key from a Groq free-plan project                                                                 |
| `GROQ_MODEL`                      | `openai/gpt-oss-20b`    | `openai/gpt-oss-20b` or `openai/gpt-oss-120b`                                                         |
| `RAG_CONTEXT_TOKEN_BUDGET`        | 3000                    | Integer from 256 to 6000 for prompt message content                                                   |
| `GROQ_TIMEOUT_MS`                 | 10000                   | Per-attempt timeout in milliseconds, from 1 to 60000                                                  |

Set both values if you want a chunk size of 200 characters or less. Invalid settings fail at startup. Start the app with overrides using a command such as `DOCUMENT_CHUNK_SIZE=800 DOCUMENT_CHUNK_OVERLAP=120 npm run start:dev`.

ContractIQ uses `@google/genai` 3.x and `@pinecone-database/pinecone` 10.x on Node.js 24. Gemini Embedding 001 supports `RETRIEVAL_DOCUMENT` and up to 2,048 input tokens. Embedding 2 uses document title and text formatting and supports up to 8,192 input tokens. Both models have free-tier text pricing. Chunk size is measured in characters, so keep the model’s token limit in mind when tuning it. Check your project's active request and token limits in AI Studio. Pinecone caps each vector request at 1,000 records and 2 MB. ContractIQ uses smaller batches and may split a batch further to fit the payload limit. [Gemini embedding models](https://aistudio.google.com/docs/embeddings) · [Gemini rate limits](https://aistudio.google.com/docs/rate-limits) · [Pinecone SDK](https://docs.pinecone.io/reference/sdks/node/overview) · [Pinecone upsert limits](https://docs.pinecone.io/guides/data/upsert-data#upsert-limits)

### Optional LLM fallback

Groq remains the default. To enable OpenRouter as the secondary provider, create
a dedicated API key at [OpenRouter](https://openrouter.ai/keys) and set it in
the private backend environment:

```env
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openai/gpt-oss-20b:free
LLM_FALLBACK_TIMEOUT_MS=10000
```

The API key is the only required OpenRouter setting; the model defaults to
`openai/gpt-oss-20b:free`. Leave both OpenRouter settings unset to disable this
option. Free endpoint availability and quotas can change. OpenRouter requests
require parameter support and exclude Groq from routing so that an outage at
the primary provider is not routed back to Groq.
[Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs) ·
[Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection).

Alternatively, set all three generic backend-only variables below to enable
a different OpenAI-compatible model that supports strict JSON schema mode.
Do not configure both options.

| Variable | Purpose |
| --- | --- |
| `LLM_FALLBACK_URL` | Full HTTPS endpoint ending in `/chat/completions` |
| `LLM_FALLBACK_API_KEY` | Secondary provider API key (secret) |
| `LLM_FALLBACK_MODEL` | Model identifier supported by the secondary provider |
| `LLM_FALLBACK_TIMEOUT_MS` | One-attempt timeout, default 10000 ms (1–60000) |

When Groq exhausts its existing retries for timeouts, connection errors, rate
limits or 5xx errors, or has no API key, the API sends the same scoped prompt to
the secondary provider exactly once. Non-transient failures (such as a rejected
API key), malformed answers, valid abstentions and invalid citations do not
trigger fallback. Each new question starts with Groq; there is no global switch
or repeated retrieval. Both providers use the same answer schema, and RagService
still verifies each citation against the owner's retrieved evidence.

With defaults the upper provider-attempt budget is about 40.75 seconds (three
10-second Groq attempts, 250/500 ms backoff, then one 10-second backup attempt),
excluding retrieval and processing. Keep proxy and client deadlines in mind.
If the backup also fails, the existing sanitized HTTP 502/503/504 mapping applies.
Only a sanitized fallback event and successful provider token usage are logged.
The evaluation runner intentionally continues to measure Groq alone.

For Render, configure these optional variables in the backend service's
environment settings; never put the API key in source control. This opt-in
allows an additional processor to receive the user's question and selected
contract passages; review its data-handling and retention terms first. No
secondary provider is called when the fallback variables are unset.

## API

Health and authentication are public. All document, search and RAG routes require `Authorization: Bearer <accessToken>`. Both authentication routes accept `email` and a 12–128 character `password`. The token has a verified account ID as its subject. Request bodies cannot set the owner.

| Method | Path                                                    | Success                                                               |
| ------ | ------------------------------------------------------- | --------------------------------------------------------------------- |
| GET    | `/health`, `/health/ready`                              | 200 liveness or MongoDB readiness                                     |
| POST   | `/auth/register`, `/auth/login`                         | 201 or 200 with `accessToken` and `tokenType`                         |
| POST   | `/documents`                                            | 201 with the stored text document                                     |
| POST   | `/documents/upload`                                     | 201 with the extracted text from multipart field `file`               |
| GET    | `/documents`, `/documents/:id`, `/documents/:id/chunks` | 200 with owned summaries, one document, or its ordered chunks         |
| GET    | `/documents/:id/indexing`                               | 200 with indexing status                                              |
| POST   | `/documents/:id/indexing/retry`                         | 200 with current or updated indexing status                           |
| DELETE | `/documents/:id`                                        | 204 after vector deletion is acknowledged and MongoDB data is removed |
| POST   | `/retrieval/search`                                     | 200 with ranked evidence                                              |
| POST   | `/rag/ask`                                              | 200 with an answer and verified citations, or an abstention           |

```sh
base=http://localhost:3001
auth_response=$(curl -fsS "$base/auth/register" -H 'Content-Type: application/json' \
  --data '{"email":"demo@example.test","password":"local demo passphrase"}')
token=$(printf '%s' "$auth_response" | node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).accessToken")
auth="Authorization: Bearer $token"

doc=$(curl -fsS "$base/documents" -H "$auth" -H 'Content-Type: application/json' \
  --data '{"title":"Synthetic agreement","content":"Section SLA-17. Payment is due within 30 days."}')
id=$(printf '%s' "$doc" | node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).id")

curl -fsS "$base/documents/$id/indexing" -H "$auth"
curl -fsS "$base/retrieval/search" -H "$auth" -H 'Content-Type: application/json' \
  --data "{\"query\":\"SLA-17\",\"strategy\":\"hybrid\",\"documentId\":\"$id\",\"topK\":5}"
curl -fsS "$base/rag/ask" -H "$auth" -H 'Content-Type: application/json' \
  --data "{\"question\":\"When is the invoice due?\",\"documentId\":\"$id\"}"
curl -fsS "$base/documents/$id" -X DELETE -H "$auth"
```

To upload a PDF, use `curl -fsS "$base/documents/upload" -H "$auth" -F 'file=@./contract.pdf'`. PDF chunks preserve one-based physical page numbers. The upload limit is 10 MiB. Express also limits JSON request bodies, and the persisted document and its chunks must fit in a 10 MiB BSON aggregate. Search queries and questions are limited to 1,000 characters. `topK` is 1–50. Both search and RAG accept optional `documentId`, `topK` and `strategy` (`semantic`, `keyword` or `hybrid`). Hybrid is the default strategy. Search also accepts `minScore` for the cosine branch only. Cosine similarity measures closeness, with no probability interpretation; hybrid scores are RRF scores rather than cosine similarities.

Invalid inputs return 400, missing or invalid tokens return 401, and a scoped request for an absent or foreign UUID returns 404. Duplicate registration returns 409. Rate limits return 429. When enabled, Swagger UI is at `/docs` and OpenAPI JSON is at `/docs-json`.

### Indexing and deletion recovery

A successful ingestion response means MongoDB stored the document. Check the indexing route for `pending`, `indexed` or `failed`. An acknowledged vector batch can take time to appear in search. If a call fails or the process exits, the retry route can continue from the saved checkpoint once any abandoned five-minute operation lease expires. Replaying a batch uses the same chunk IDs. Pinecone indexes keyword text and dense vectors in the same write. The API validates each result against MongoDB before citing it.

Deletion first writes a tombstone, which hides the document from reads, search and RAG. It deletes the saved chunk IDs within the owner's namespace and then removes the MongoDB record. If cleanup fails, a 503 tells the owner to repeat DELETE. A conflicting operation returns 409. Use the original Pinecone index for cleanup. Data that was indexed before owner namespaces were introduced must be re-ingested under an authenticated user. The old global namespace is outside this API's cleanup path.

## Deployment and privacy

### Render Free hosting

The root `render.yaml` defines two free Node.js web services. In the Render Dashboard, create a Blueprint from this GitHub repository and grant Render access to the repository. Supply fresh values for `MONGODB_URI`, `GEMINI_API_KEY`, `PINECONE_API_KEY`, and `GROQ_API_KEY` in Render's secret fields. The Blueprint generates a separate JWT secret and connects the frontend to the deployed API URL. Add the backend service's outbound IP ranges to the Atlas project access list if needed. Open the `contractiq-web` URL once both services are ready. Free instances can sleep when idle and share the workspace's free instance hours. [Render Blueprints](https://render.com/docs/infrastructure-as-code) · [Free service limits](https://render.com/docs/free) · [Outbound IP ranges](https://render.com/docs/outbound-ip-addresses)

### Node.js deployment

Deploy the apps as separate Node.js 24 services with `backend/` and `frontend/` as their respective working directories. Build the backend with `npm run build` and start it with `npm run start:prod`. Build the frontend with `npm run build` and run `npx next start` with the host and port required by your platform. Set `CONTRACTIQ_API_URL` to the backend address reachable from the frontend server. Provide secrets through your deployment platform and use `/health/ready` for the backend readiness check. The API handles termination signals and closes the MongoDB client. For Atlas Free, use a dedicated database user with access to the application database, a restricted network access list and the Atlas TLS connection string. On public deployments, terminate HTTPS at a trusted proxy, set body and time limits there, disable Swagger unless you intend to expose it, and set a shutdown grace period. [MongoDB Atlas connection guide](https://www.mongodb.com/docs/atlas/driver-connection/) · [NestJS lifecycle](https://docs.nestjs.com/fundamentals/lifecycle-events)

MongoDB stores extracted text, chunk text, account records and in-flight embedding checkpoints. Gemini receives document chunks and semantic search queries. Pinecone stores passage text, metadata and vectors, and receives keyword queries. Groq receives questions and selected passages. The API logs operation timing and outcome without contract text or keys. Proxy, database and provider retention settings are controlled separately. Google states that unpaid Gemini requests may be used for product improvement and reviewed by humans under its unpaid-service terms, with regional rules. Use synthetic or appropriately redacted data for the free-tier demo. Review each provider's terms and retention controls before handling confidential contracts. Application deletion cannot remove provider logs or existing backups. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [Groq data controls](https://console.groq.com/docs/your-data) · [Pinecone security](https://www.pinecone.io/security/)

## Verification

From the repository root, run the backend checks.

```sh
cd backend
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

Supply `TEST_MONGODB_URI` for the HTTP suite to verify MongoDB persistence and restart recovery. Use a disposable test server. The suite creates and drops randomly named test databases. Gemini, Pinecone and Groq remain mocked in those tests.

With real free-tier provider credentials, MongoDB and a dedicated test index, use `npm run smoke:indexing`, `npm run smoke:retrieval` or `npm run smoke:rag`. Each smoke test uses a new synthetic user and document in a private namespace and attempts cleanup on exit.

## RAG evaluation

Run the evaluation commands from `backend/`.

```sh
npm run eval:rag
```

The runner uses 32 labeled questions across four synthetic contracts. Each round covers factual, paraphrased, exact-identifier, multi-clause, unanswerable, conflicting, document-scoped, and prompt-injection questions. The fixtures provide clause IDs, expected phrases and citation excerpts. The same questions run against semantic, keyword (BM25 in production), and hybrid (RRF). The runner uses the application retrieval and RAG services with private in-memory stores and starts without credentials. The isolated MiniSearch fixture approximates the keyword branch for evaluation and does not measure Pinecone BM25. The current runner writes `evaluation-reports/rag-mock-v2.json` and `evaluation-reports/rag-mock-v2.md` (report schema version 2; three strategies). The historical four-strategy `rag-mock.json` and `rag-mock.md` are preserved unchanged. Use `--out` to keep reports from multiple cohorts, or `--top-k` to change K from the default of five.

### How to read the report

- **Retrieval.** Precision@K divides unique relevant hits by K. Recall@K divides them by the annotated relevant count. MRR@K averages the reciprocal rank of the first relevant hit within K, with a miss worth zero. Cases without a labeled relevant clause are excluded from these three means. The report shows mean and p95 retrieval latency. One query embedding is reused across strategies, with its measured time included for semantic and hybrid retrieval.
- **Generation.** Deterministic correctness checks all expected fact phrases and configured forbidden phrases. The faithfulness proxy also checks that the labeled supporting evidence was in the actual prompt. Citation validity checks the returned metadata and verbatim quote against that context. Citation support checks whether a valid quote contains the annotated supporting phrase. Cited-fact coverage measures how many expected facts have a supporting citation. Correct abstention is measured on unanswerable cases. Generation latency covers attempted model calls, excluding quota waits. Token totals and means use provider-reported values when available.
- **Limits.** Phrase matching can miss valid paraphrases or accept an answer that names the right facts but connects them incorrectly. Citation metrics measure the citations returned by the API, after its own verification. Scores apply to these synthetic clauses, with one clause per chunk. They do not test PDF extraction, chunk boundary quality, or production search infrastructure. Mock semantic and generation use hashed words and an extractive stub. A mock winner applies to those stubs and this corpus only.

### Optional live-model run and judge

```sh
npm run eval:rag -- --live --offset 0 --limit 8
npm run eval:rag -- --live --judge --offset 8 --limit 8 --out evaluation-reports/second-cohort
```

Live mode requires `GEMINI_API_KEY` and `GROQ_API_KEY` from free-tier projects. It uses live embeddings and generation with the same isolated exact-cosine store. Pinecone and application documents are outside the evaluation. Reports use `rag-live-v2` filenames. Live runs default to eight cases and cap the cohort at 16 without a judge or eight with one. The runner shares query embeddings, sends requests serially, uses one attempt per operation, and stops calling a provider after throttling. It spaces Gemini calls by at least two seconds and Groq calls by at least 31 seconds, with caps of 32 embedding and 64 generation/judge calls per run. Check available quota before running, especially when other workloads share the project. [Gemini rate limits](https://aistudio.google.com/docs/rate-limits) · [Groq rate limits](https://console.groq.com/docs/rate-limits)

The optional Groq judge grades factual correctness, faithfulness, and citation support separately from the deterministic metrics. It can favor its own model's wording, overlook unsupported claims, or respond differently to injected text. Use reviewer labels for a higher-confidence comparison. The report never uses judge scores to select the retrieval winner.

### Historical Phase 7 mock results (four strategies)

| Strategy      | Precision@5 | Recall@5 | MRR@5 |
| ------------- | ----------: | -------: | ----: |
| semantic      |       0.193 |    0.759 | 0.623 |
| keyword       |       0.178 |    0.648 | 0.552 |
| hybrid        |       0.207 |    0.796 | 0.657 |
| hybrid_rerank |       0.207 |    0.796 | 0.639 |

These are 128 historical comparisons from the unchanged [original mock report](backend/evaluation-reports/rag-mock.md). Lexical reranking tied plain hybrid on precision, recall, and deterministic answer correctness (28.13%), but lowered MRR from 0.657 to 0.639. This motivated removal; it is not a claim about all contracts or production quality.

### Current three-strategy mock results

The [version 2 mock report](backend/evaluation-reports/rag-mock-v2.md) repeats the same 32 questions for each remaining strategy (96 comparisons, zero run errors). All three strategies reproduce the historical precision, recall, MRR, and deterministic correctness scores. Hybrid remains strongest on retrieval (precision 0.207, recall 0.796, MRR 0.657); semantic has the highest mock answer correctness (31.25% vs. hybrid 28.13%). This benchmark does not establish live-model quality or production latency.

### Migration: removal of lexical reranking

- The optional lexical reranker and its environment settings (`RETRIEVAL_RERANK_ENABLED`, `RETRIEVAL_RERANK_MAX_CANDIDATES`) have been removed. Delete these obsolete settings.
- **Breaking request change:** omit `rerank` from both `POST /retrieval/search` and `POST /rag/ask`, even when it was `false`. The existing strict DTO validation now returns HTTP 400 for that property. Response DTOs and authentication are unchanged.
- Requests without `strategy` now use hybrid (previously semantic on the API and keyword in the workspace). To retain the old behavior, explicitly pass `strategy: "semantic"` or `"keyword"`. Remove or update any older frontend `CONTRACTIQ_DEFAULT_STRATEGY=keyword` setting to `hybrid` if you want the new default.
- Deploy the updated frontend before or alongside the backend; an old frontend still sends the removed property. Repository callers (workspace, proxy/API client, evaluation, smoke scripts and tests) were checked. External clients must be migrated separately.
- Observability: the old reranking timing field and fallback event are removed. Evaluation JSON has schema version 2 and no fourth strategy or reranking-setting fields; old reports retain schema version 1.
- No change to the MongoDB schema or Pinecone index is needed. Tenant filtering, MongoDB ownership checks, and citation verification remain in the same path. MiniSearch and the shared tokenizer remain because the offline evaluation still uses them, not for production reranking.

## Known limitations

- Pinecone Starter's namespace and request quotas bound the number of users and workloads this demo can support. Provider writes and deletes are eventually visible. [Pinecone index limits](https://docs.pinecone.io/guides/indexes/index-data-overview)
- The rate limiter keeps counters per process. A multi-instance deployment needs shared rate limiting.
- Access tokens expire and require a new login. There is no token revocation, email verification or account recovery. Document retries are explicit API operations.
- Image-only PDFs need OCR before ingestion. Original PDF files are discarded after extraction. The aggregate size cap keeps checkpoint updates atomic on a standalone MongoDB instance.
- Chunking and retrieval quality affect what the model can see. Verified excerpts show the source actually appeared in the prompt. Answers can still misinterpret it. Use the cited clauses to verify conclusions.
