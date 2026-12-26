# ContractIQ live-model evaluation

**Live Gemini and Groq.** Both modes use isolated in-memory exact cosine search. Pinecone is outside this benchmark.

8 synthetic cases per strategy, starting at dataset offset 0, with K=5. Judge disabled.

| Strategy | Precision@5 | Recall@5 | MRR@5 | Retrieval p95 ms | Correct | Faithful | Valid citations | Supported citations | Cited facts | Correct abstention | Generation p95 ms | Tokens | Errors | Embedding failures |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| semantic | 0.257 | 1.000 | 0.929 | 519.934 | 1.000 | 1.000 | 1.000 | 0.929 | 1.000 | 1.000 | 599.557 | 4714 | 0 | 0 |
| keyword | 0.200 | 0.786 | 0.619 | 1.171 | 0.750 | 1.000 | 1.000 | 0.900 | 1.000 | 1.000 | 808.868 | 3146 | 0 | 0 |
| hybrid | 0.257 | 1.000 | 0.929 | 520.777 | 1.000 | 1.000 | 1.000 | 0.929 | 1.000 | 1.000 | 706.490 | 4682 | 0 | 0 |

Highest measured recall, using MRR to break ties: **semantic, hybrid** for this run.

Retrieval metrics use cases with annotated relevant clauses. Faithfulness and citation metrics use answered cases with applicable labels. Blank metrics are unavailable. Generation failures count as incorrect and are reported separately. Timings exclude deliberate quota pacing.
Each question embedding is shared across strategies and its measured cost is included for semantic and hybrid retrieval.
