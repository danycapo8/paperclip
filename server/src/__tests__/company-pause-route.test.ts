import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCompanyService = vi.hoisted(() => ({
  list: vi.fn(),
  stats: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  remove: vi.fn(),
}));

const mockAgentService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockAccessService = vi.hoisted(() => ({
  ensureMembership: vi.fn(),
}));

const mockBudgetService = vi.hoisted(() => ({
  upsertPolicy: vi.fn(),
}));

const mockCompanyPortabilityService = vi.hoisted(() => ({
  exportBundle: vi.fn(),
  previewExport: vi.fn(),
  previewImport: vi.fn(),
  importBundle: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn());
const mockFeedbackService = vi.hoisted(() => ({
  listIssueVotesForUser: vi.fn(),
  listFeedbackTraces: vi.fn(),
  getFeedbackTraceById: vi.fn(),
  saveIssueVote: vi.fn(),
}));

vi.mock("../services/index.js", () => ({
  accessService: () => mockAccessService,
  agentService: () => mockAgentService,
  budgetService: () => mockBudgetService,
  companyPortabilityService: () => mockCompanyPortabilityService,
  companyService: () => mockCompanyService,
  feedbackService: () => mockFeedbackService,
  logActivity: mockLogActivity,
}));

function createCompany(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-07-02T02:00:00.000Z");
  return {
    id: "company-1",
    name: "Paperclip",
    description: null,
    status: "paused",
    issuePrefix: "PAP",
    issueCounter: 568,
    budgetMonthlyCents: 0,
    spentMonthlyCents: 0,
    requireBoardApprovalForNewAgents: false,
    brandColor: null,
    logoAssetId: null,
    logoUrl: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function createApp(actor: Record<string, unknown>) {
  const [{ companyRoutes }, { errorHandler }] = await Promise.all([
    vi.importActual<typeof import("../routes/companies.js")>("../routes/companies.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = actor;
    next();
  });
  app.use("/api/companies", companyRoutes({} as any));
  app.use(errorHandler);
  return app;
}

const boardActor = { type: "board", userId: "user-1", source: "local_implicit" };

describe("POST /api/companies/:companyId/pause", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../routes/companies.js");
    vi.doUnmock("../middleware/index.js");
    vi.clearAllMocks();
  });

  it("pauses a company for board callers and logs the activity", async () => {
    const company = createCompany({ status: "paused" });
    mockCompanyService.pause.mockResolvedValue(company);
    const app = await createApp(boardActor);

    const res = await request(app).post("/api/companies/company-1/pause").send({});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("paused");
    expect(mockCompanyService.pause).toHaveBeenCalledWith("company-1", "manual");
    expect(mockLogActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        companyId: "company-1",
        actorType: "user",
        actorId: "user-1",
        action: "company.paused",
        entityType: "company",
        entityId: "company-1",
      }),
    );
  });

  it("returns 404 when the company does not exist", async () => {
    mockCompanyService.pause.mockResolvedValue(null);
    const app = await createApp(boardActor);

    const res = await request(app).post("/api/companies/missing/pause").send({});

    expect(res.status).toBe(404);
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("rejects non-board callers", async () => {
    const app = await createApp({ type: "agent", agentId: "agent-1", companyId: "company-1", source: "agent_key" });

    const res = await request(app).post("/api/companies/company-1/pause").send({});

    expect(res.status).toBe(403);
    expect(mockCompanyService.pause).not.toHaveBeenCalled();
  });
});

describe("POST /api/companies/:companyId/resume", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../routes/companies.js");
    vi.doUnmock("../middleware/index.js");
    vi.clearAllMocks();
  });

  it("resumes a company for board callers and logs the activity", async () => {
    const company = createCompany({ status: "active" });
    mockCompanyService.resume.mockResolvedValue(company);
    const app = await createApp(boardActor);

    const res = await request(app).post("/api/companies/company-1/resume").send({});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("active");
    expect(mockCompanyService.resume).toHaveBeenCalledWith("company-1");
    expect(mockLogActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        companyId: "company-1",
        action: "company.resumed",
        entityType: "company",
        entityId: "company-1",
      }),
    );
  });

  it("returns 404 when the company does not exist", async () => {
    mockCompanyService.resume.mockResolvedValue(null);
    const app = await createApp(boardActor);

    const res = await request(app).post("/api/companies/missing/resume").send({});

    expect(res.status).toBe(404);
    expect(mockLogActivity).not.toHaveBeenCalled();
  });
});
