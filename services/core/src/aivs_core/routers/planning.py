from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    AgentSessionCreateRequest = bindings['AgentSessionCreateRequest']
    AgentSessionPrepareRequest = bindings['AgentSessionPrepareRequest']
    Any = bindings['Any']
    CandidateAdoptRequest = bindings['CandidateAdoptRequest']
    CandidateGenerationCreateRequest = bindings['CandidateGenerationCreateRequest']
    CaptionsProviderCreateRequest = bindings['CaptionsProviderCreateRequest']
    CaptionsProviderPrepareRequest = bindings['CaptionsProviderPrepareRequest']
    CaptionsProviderProposalApplyRequest = bindings['CaptionsProviderProposalApplyRequest']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DomainError = bindings['DomainError']
    EditingGrammarPrepareRequest = bindings['EditingGrammarPrepareRequest']
    EditingGrammarProposalApplyRequest = bindings['EditingGrammarProposalApplyRequest']
    EditingGrammarProposalCreateRequest = bindings['EditingGrammarProposalCreateRequest']
    EgressPrepareRequest = bindings['EgressPrepareRequest']
    ProviderError = bindings['ProviderError']
    TimelinePatchGenerationCreateRequest = bindings['TimelinePatchGenerationCreateRequest']
    TimelinePatchPrepareRequest = bindings['TimelinePatchPrepareRequest']
    TimelinePatchProposalApplyRequest = bindings['TimelinePatchProposalApplyRequest']
    WorklistApplyRequest = bindings['WorklistApplyRequest']
    WorklistCreateRequest = bindings['WorklistCreateRequest']
    WorklistPrepareRequest = bindings['WorklistPrepareRequest']
    _domain = bindings['_domain']
    _error = bindings['_error']
    require_ui = bindings['require_ui']
    state = bindings['state']
    with_current_preview = bindings['with_current_preview']

    @router.get("/api/v1/recipes")
    async def list_recipes(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return {"items": state.recipes.list()}

    @router.get("/api/v1/recipes/{recipe_id}")
    async def get_recipe(recipe_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.recipes.public(state.recipes.get(recipe_id))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/providers/{provider_config_id}/timeline-patch-capability-test")
    async def test_timeline_patch_provider_capability(
        provider_config_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.timeline_patch_planning.test_provider_capability(provider_config_id)
        except (DomainError, ProviderError) as exc:
            raise (
                _domain(exc) if isinstance(exc, DomainError) else _error(exc.code, exc.message, 503)
            )

    @router.post("/api/v1/providers/{provider_config_id}/candidate-planning-capability-test")
    async def test_candidate_provider_capability(
        provider_config_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.planning.test_candidate_provider_capability(provider_config_id)
        except (DomainError, ProviderError) as exc:
            raise (
                _domain(exc) if isinstance(exc, DomainError) else _error(exc.code, exc.message, 503)
            )

    @router.post("/api/v1/projects/{project_id}/candidate-generations/prepare")
    async def prepare_generation(
        project_id: str, request: EgressPrepareRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.planning.prepare(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/candidate-generations")
    async def create_generation(
        project_id: str,
        request: CandidateGenerationCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.planning.create_generation(
                project_id, request.egress_preview_id, request.payload_sha256, state.jobs
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/candidate-generations")
    async def list_candidate_generations(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.planning.list_generations(project_id)}

    @router.get("/api/v1/candidate-generations/{candidate_generation_id}")
    async def get_candidate_generation(
        candidate_generation_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.planning.get_generation(candidate_generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/candidate-plans")
    async def list_candidate_plans(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.planning.list_candidates(project_id)}

    @router.get("/api/v1/candidate-plans/{candidate_plan_id}")
    async def get_candidate_plan(
        candidate_plan_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.planning.get_candidate(candidate_plan_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get(
        "/api/v1/projects/{project_id}/candidate-plans/"
        "{candidate_plan_id}/clips/{candidate_clip_id}"
    )
    async def get_candidate_clip(
        project_id: str,
        candidate_plan_id: str,
        candidate_clip_id: str,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.planning.get_candidate_clip(
                project_id, candidate_plan_id, candidate_clip_id
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/candidate-plans/{candidate_plan_id}/adopt")
    async def adopt_candidate(
        project_id: str,
        candidate_plan_id: str,
        request: CandidateAdoptRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.planning.adopt(project_id, candidate_plan_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline-patch-generations/prepare")
    async def prepare_timeline_patch_generation(
        project_id: str,
        request: TimelinePatchPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.timeline_patch_planning.prepare(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline-patch-generations")
    async def create_timeline_patch_generation(
        project_id: str,
        request: TimelinePatchGenerationCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.timeline_patch_planning.create_generation(
                project_id,
                request.timeline_patch_egress_preview_id,
                request.payload_sha256,
                state.jobs,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/timeline-patch-generations")
    async def list_timeline_patch_generations(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.timeline_patch_planning.list_generations(project_id)}

    @router.get("/api/v1/timeline-patch-generations/{generation_id}")
    async def get_timeline_patch_generation(
        generation_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.timeline_patch_planning.get_generation(generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/timeline-patch-proposals")
    async def list_timeline_patch_proposals(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.timeline_patch_planning.list_proposals(project_id)}

    @router.get("/api/v1/timeline-patch-proposals/{proposal_id}")
    async def get_timeline_patch_proposal(
        proposal_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.timeline_patch_planning.get_proposal(proposal_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline-patch-proposals/{proposal_id}/apply")
    async def apply_timeline_patch_proposal(
        project_id: str,
        proposal_id: str,
        request: TimelinePatchProposalApplyRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            revision = state.timeline_patch_planning.apply(
                project_id, proposal_id, request.model_dump()
            )
            return with_current_preview(state.timelines.get_state(revision["project_id"]))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/editing-grammar/planners")
    async def list_editing_grammar_planners(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return state.editing_grammar.list_planners()

    @router.post("/api/v1/projects/{project_id}/editing-grammar/prepare")
    async def prepare_editing_grammar(
        project_id: str,
        request: EditingGrammarPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.editing_grammar.prepare(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/editing-grammar/proposals")
    async def create_editing_grammar_proposal(
        project_id: str,
        request: EditingGrammarProposalCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.editing_grammar.propose(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/editing-grammar/proposals")
    async def list_editing_grammar_proposals(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.editing_grammar.list_proposals(project_id)}

    @router.get("/api/v1/projects/{project_id}/editing-grammar/proposals/{proposal_id}")
    async def get_editing_grammar_proposal(
        project_id: str,
        proposal_id: str,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.editing_grammar.get_proposal(project_id, proposal_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/editing-grammar/proposals/{proposal_id}/apply")
    async def apply_editing_grammar_proposal(
        project_id: str,
        proposal_id: str,
        request: EditingGrammarProposalApplyRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            revision = state.editing_grammar.apply(
                project_id, proposal_id, request.model_dump()
            )
            return with_current_preview(state.timelines.get_state(revision["project_id"]))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/providers/{provider_id}/captions-provider-capability-test")
    async def test_captions_provider_capability(provider_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return await state.captions_provider_egress.test_capability(provider_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/captions-provider/prepare")
    async def prepare_captions_provider(project_id: str, request: CaptionsProviderPrepareRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.prepare(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/captions-provider")
    async def create_captions_provider(project_id: str, request: CaptionsProviderCreateRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.create(project_id, request.captions_provider_egress_preview_id, request.payload_sha256, state.jobs)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/captions-provider-generations/{generation_id}/proposal")
    async def create_captions_provider_proposal(project_id: str, generation_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.create_proposal(project_id, generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/captions-provider-generations/{generation_id}/proposal")
    async def get_captions_provider_proposal(project_id: str, generation_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.get_proposal_for_generation(project_id, generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/captions-provider-proposals/{proposal_id}/apply")
    async def apply_captions_provider_proposal(project_id: str, proposal_id: str, request: CaptionsProviderProposalApplyRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            revision = state.captions_provider_egress.apply_proposal(project_id, proposal_id, request.model_dump())
            return with_current_preview(state.timelines.get_state(revision["project_id"]))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/captions-provider-proposals/{proposal_id}")
    async def get_captions_provider_proposal_by_id(project_id: str, proposal_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.get_proposal(project_id, proposal_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/captions-provider-generations/{generation_id}")
    async def get_captions_provider(project_id: str, generation_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.captions_provider_egress.get(project_id, generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/worklists/prepare")
    async def prepare_worklist(project_id: str, request: WorklistPrepareRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try: return state.worklists.prepare(project_id, request.model_dump())
        except DomainError as exc: raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/worklists")
    async def create_worklist(project_id: str, request: WorklistCreateRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try: return state.worklists.create(project_id, request.model_dump())
        except DomainError as exc: raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/worklists")
    async def list_worklists(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return {"items": state.worklists.list(project_id)}

    @router.get("/api/v1/projects/{project_id}/worklists/{worklist_id}")
    async def get_worklist(project_id: str, worklist_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try: return state.worklists.get(project_id, worklist_id)
        except DomainError as exc: raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/worklists/{worklist_id}/cancel")
    async def cancel_worklist(project_id: str, worklist_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try: return state.worklists.cancel(project_id, worklist_id)
        except DomainError as exc: raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/worklists/{worklist_id}/steps/{step_id}/apply")
    async def apply_worklist_step(project_id: str, worklist_id: str, step_id: str, request: WorklistApplyRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            result = state.worklists.apply(project_id, worklist_id, step_id, request.model_dump())
            return with_current_preview(state.timelines.get_state(project_id))
        except DomainError as exc: raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/agent-sessions/prepare")
    async def prepare_agent_session(
        project_id: str,
        request: AgentSessionPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.agent_sessions.prepare(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/agent-sessions")
    async def create_agent_session(
        project_id: str,
        request: AgentSessionCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.agent_sessions.create_session(
                project_id,
                request.agent_session_egress_preview_id,
                request.payload_sha256,
                state.jobs,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/agent-sessions")
    async def list_agent_sessions(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return {"items": state.agent_sessions.list_sessions(project_id)}

    @router.get("/api/v1/agent-sessions/{agent_session_id}")
    async def get_agent_session(
        agent_session_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.agent_sessions.get_session(agent_session_id)
        except DomainError as exc:
            raise _domain(exc) from exc
    return router
