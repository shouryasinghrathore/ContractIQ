# ContractIQ mock evaluation

**Mock-only.** Hashed word vectors and a deterministic extractive stub replace Gemini and Groq. Scores verify the harness and describe these stubs.

32 synthetic cases per strategy, starting at dataset offset 0, with K=5. Judge disabled.

| Strategy | Precision@5 | Recall@5 | MRR@5 | Retrieval p95 ms | Correct | Faithful | Valid citations | Supported citations | Cited facts | Correct abstention | Generation p95 ms | Tokens | Errors | Embedding failures |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| semantic | 0.193 | 0.759 | 0.623 | 1.570 | 0.313 | 0.320 | 1.000 | 0.560 | 0.524 | 0.200 | 0.180 | — | 0 | 0 |
| keyword | 0.178 | 0.648 | 0.552 | 0.778 | 0.250 | 0.280 | 1.000 | 0.480 | 0.452 | 0.200 | 0.577 | — | 0 | 0 |
| hybrid | 0.207 | 0.796 | 0.657 | 2.620 | 0.281 | 0.320 | 1.000 | 0.480 | 0.476 | 0.200 | 0.359 | — | 0 | 0 |

Highest measured recall, using MRR to break ties: **hybrid** for this run.

Retrieval metrics use cases with annotated relevant clauses. Faithfulness and citation metrics use answered cases with applicable labels. Blank metrics are unavailable. Generation failures count as incorrect and are reported separately. Timings exclude deliberate quota pacing.
Mock timings are local execution measurements and cannot predict production latency or quality.
