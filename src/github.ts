export interface RepoFileRequest {
  apiUrl: string;
  token: string;
  repository: string;
  path: string;
  ref: string;
}

export async function readRepoFile(
  { apiUrl, token, repository, path, ref }: RepoFileRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url = `${apiUrl}/repos/${repository}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github.raw+json",
      Authorization: `Bearer ${token}`,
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
  return response.text();
}
