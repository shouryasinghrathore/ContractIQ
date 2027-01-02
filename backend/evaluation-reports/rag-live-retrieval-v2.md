# ContractIQ live retrieval evaluation

32 synthetic questions per strategy, starting at dataset offset 0, with K=5. Retrieval metrics use cases with annotated evidence.

Gemini embeds the synthetic contract clauses and questions. Semantic retrieval uses isolated exact cosine search, keyword retrieval uses MiniSearch, and hybrid uses reciprocal rank fusion. This benchmark measures retrieval with answer generation disabled.

| Strategy | Scored cases | Precision@5 | Recall@5 | MRR@5 | Retrieval p95 ms | Retrieval errors | Embedding failures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| semantic | 27 | 0.259 | 1.000 | 0.981 | 456.976 | 0 | 0 |
| keyword | 27 | 0.178 | 0.648 | 0.552 | 0.794 | 0 | 0 |
| hybrid | 27 | 0.259 | 1.000 | 0.920 | 457.000 | 0 | 0 |

**semantic** ranked first by recall, with MRR as the tiebreaker.
