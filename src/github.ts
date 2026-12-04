export interface Repo {
  apiUrl: string;
  token: string;
  repository: string;
}

export interface DirEntry {
  name: string;
  type: string;
}

async function getContent(
  repo: Repo,
  path: string,
  ref: string,
  accept: string,
  fetchImpl: typeof fetch,
): Promise<Response | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url = `${repo.apiUrl}/repos/${repo.repository}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${repo.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `GitHub API returned ${response.status} for ${path}@${ref.slice(0, 12)}. ` +
        "The token needs `contents: read` on this repository.",
    );
  }
  return response;
}

export async function readFile(repo: Repo, path: string, ref: string, fetchImpl: typeof fetch = fetch) {
  const response = await getContent(repo, path, ref, "application/vnd.github.raw+json", fetchImpl);
  return response ? response.text() : null;
}

export async function listDir(
  repo: Repo,
  path: string,
  ref: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DirEntry[] | null> {
  const response = await getContent(repo, path, ref, "application/vnd.github+json", fetchImpl);
  if (!response) return null;
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error(`${path} is a file, expected a directory.`);
  return body.map((entry: { name?: unknown; type?: unknown }) => ({
    name: String(entry.name),
    type: String(entry.type),
  }));
}
