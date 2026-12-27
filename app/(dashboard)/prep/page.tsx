export default function PrepPage() {
  return (
    <section className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Prep for a role</h1>
      <div className="rounded-lg border border-dashed border-neutral-300 p-8 dark:border-neutral-700">
        <p className="text-neutral-500">
          Day 2 feature. Paste a job description → get your top 10 most relevant stories
          (semantic ranking via pgvector embeddings).
        </p>
      </div>
    </section>
  );
}
