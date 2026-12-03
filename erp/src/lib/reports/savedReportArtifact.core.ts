/** Saved-report artifact availability (ARGUS #445). */
export interface SavedReportArtifactLike {
  storageKey?: string | null;
  fileUrl?: string | null;
  /**
   * Server-projected availability flag (ARGUS #1274). The stored object key and
   * its public URL are no longer returned by the API, so list/detail responses
   * carry this boolean instead and the UI never needs the raw location.
   */
  hasArtifact?: boolean | null;
}

export function hasSavedReportArtifact(report: SavedReportArtifactLike): boolean {
  if (report.hasArtifact === true) return true;
  return Boolean(report.storageKey || report.fileUrl);
}

export function savedReportArtifactLabel(report: SavedReportArtifactLike): string {
  return hasSavedReportArtifact(report) ? 'Artifact ready' : 'Artifact unavailable';
}

/** Fields a saved report may expose to the client. */
export interface SavedReportViewSource extends SavedReportArtifactLike {
  id: string;
  name: string;
  reportType: string;
  filters: unknown;
  format?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface SavedReportView {
  id: string;
  name: string;
  reportType: string;
  filters: unknown;
  format: string | null;
  hasArtifact: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

/**
 * ARGUS #1274: project a saved report for API responses without the object
 * `storageKey` or the bucket `fileUrl`.
 *
 * Financial artifacts are private. The only supported read paths are the
 * authenticated `/api/reports/saved/[id]/download` route (which streams the
 * object after session + tenant + permission checks); leaking the public object
 * URL turned possession of a link into authorization. `hasArtifact` preserves
 * the UI's ability to enable/disable the View/Download actions.
 */
export function toSavedReportView(report: SavedReportViewSource): SavedReportView {
  return {
    id: report.id,
    name: report.name,
    reportType: report.reportType,
    filters: report.filters,
    format: report.format ?? null,
    hasArtifact: hasSavedReportArtifact(report),
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}
