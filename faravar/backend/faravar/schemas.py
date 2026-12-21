from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
Money = Annotated[int, Field(ge=0, lt=10**20)]
Qty = Annotated[Decimal, Field(ge=0)]
State = Literal["known", "unknown", "not_applicable"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    def values(self, *exclude: str) -> dict:
        return self.model_dump(exclude_none=True, exclude=set(exclude), mode="json")


class Write(Strict):
    valid_from: AwareDatetime | None = None
    valid_to: AwareDatetime | None = None


class Scoped(Write):
    company_id: UUID | None = None


class Change(Write):
    expected_version: int = Field(ge=1)


# ---------------------------------------------------------------- identity
class Identifier(Strict):
    key: Literal["national_code", "serial_no", "item_code"]
    value: Text
    legal_basis: Text | None = None


class EntityIn(Write):
    ontological_kind: Literal["capital", "process"]
    display_name: Text
    note: Text | None = None
    id: UUID | None = None  # keeps an identity issued elsewhere during data migration
    concept_id: UUID | None = None
    company_id: UUID | None = None  # where the identifiers are recorded; the entity itself has no company
    identifiers: list[Identifier] = []
    confirm_new_reason: Text | None = None


class EntityChange(Change):
    display_name: Text | None = None
    note: Text | None = None


class ClassificationIn(Write):
    entity_id: UUID
    concept_id: UUID
    evidence_id: UUID | None = None


RelationType = Literal["shareholder", "ceo", "consultant", "competitor", "supplier", "customer", "employment", "partner",
                       "part_of", "owns", "bom_component", "authority_grant", "located_at", "produced_by", "knowledge_doc", "other"]


class RelationIn(Scoped):
    relation_type: RelationType
    subject_entity_id: UUID
    object_entity_id: UUID | None = None
    role_label: Text | None = None
    rights: dict[str, Any] = {}
    quantity: Qty | None = None
    unit: Text | None = None
    evidence_id: UUID | None = None


class RelationChange(Strict):
    expected_version: int = Field(ge=1)
    action: Literal["end", "suspend", "resume", "transform"]
    effective_at: AwareDatetime
    reason: Text
    role_label: Text | None = None
    rights: dict[str, Any] | None = None


class AttributeIn(Scoped):
    attribute_key: Text
    value: Any = None
    unit: Text | None = None
    value_state: State = "known"
    sensitivity: int = Field(0, ge=0, le=3)
    legal_basis: Text | None = None
    evidence_id: UUID | None = None


class AttributeChange(Change):
    value: Any = None
    unit: Text | None = None
    value_state: State | None = None
    evidence_id: UUID | None = None


class BranchIn(Scoped):
    entity_id: UUID
    label: Text
    parent_branch_id: UUID | None = None
    context: dict[str, Any] = {}


# ---------------------------------------------------------------- measures
class CapabilityIn(Write):
    code: Text
    name_fa: Text
    scale: Text | None = None
    unit: Text | None = None
    method: Text | None = None
    domain: Text | None = None
    applies_to_kind: Literal["capital", "process", "both"] = "capital"


class CapabilityChange(Change):
    name_fa: Text | None = None
    scale: Text | None = None
    unit: Text | None = None
    method: Text | None = None
    domain: Text | None = None


class ObservationIn(Scoped):
    subject_entity_id: UUID | None = None
    subject_run_id: UUID | None = None
    capability_id: UUID | None = None
    attribute_key: Text | None = None
    value: Any = None
    unit: Text | None = None
    value_state: Literal["known", "unknown"] = "known"
    method: Text
    source: Text
    reliability: Literal["A", "B", "C", "D"]
    purpose: Literal["measurement", "valuation", "environment", "depreciation"] = "measurement"
    event_id: UUID | None = None
    environment_observation_id: UUID | None = None
    evidence_id: UUID | None = None


class CapabilityStateIn(Scoped):
    subject_entity_id: UUID
    capability_id: UUID
    state_kind: Literal["potential", "performance"]
    value_num: Decimal
    unit: Text | None = None
    acceptance_rule: Text
    observation_ids: list[UUID] = Field(min_length=1)


# --------------------------------------------------------------- processes
class ControlPoint(Strict):
    name: Text
    note: Text | None = None


class ProcessDefIn(Scoped):
    process_entity_id: UUID | None = None  # omitted: a process entity is registered with the same name
    parent_process_entity_ids: list[UUID] = []
    level: Literal["processing_system", "production_system", "opc", "station", "operation", "atomic_step"]
    box_type: Literal["processing", "link"]
    fundamental_actions: list[Annotated[int, Field(ge=1, le=10)]] = Field(min_length=1)
    name: Text
    inputs_spec: list[Any] = []
    outputs_spec: list[Any] = []
    control_points: list[ControlPoint] = []
    nominal_capacity: Qty | None = None
    unit: Text | None = None


class ProcessDefChange(Change):
    box_type: Literal["processing", "link"] | None = None
    fundamental_actions: list[Annotated[int, Field(ge=1, le=10)]] | None = Field(None, min_length=1)
    name: Text | None = None
    inputs_spec: list[Any] | None = None
    outputs_spec: list[Any] | None = None
    control_points: list[ControlPoint] | None = None
    nominal_capacity: Qty | None = None
    unit: Text | None = None


class RunIn(Scoped):
    process_def_id: UUID
    process_def_version: int | None = None  # omitted: the current version, then pinned
    branch_id: UUID | None = None
    value_case_id: UUID | None = None
    run_status: Literal["planned", "running", "done"] = "planned"
    started_at: AwareDatetime | None = None
    ended_at: AwareDatetime | None = None
    note: Text | None = None


class RunChange(Change):
    run_status: Literal["planned", "running", "done", "cancelled"] | None = None
    started_at: AwareDatetime | None = None
    ended_at: AwareDatetime | None = None
    branch_id: UUID | None = None
    note: Text | None = None


class ParticipationIn(Write):
    entity_id: UUID
    role: Literal["input", "output", "resource", "operator", "energy", "tool", "knowledge"]
    document_kind: Literal["receipt", "issue"] | None = None
    document_no: Text | None = None
    quantity: Qty | None = None
    unit: Text | None = None
    value_amount: Money | None = None
    value_state: State | None = None
    depreciation_amount: Money | None = None
    depreciation_state: State | None = None


class ParticipationChange(Change):
    document_kind: Literal["receipt", "issue"] | None = None
    document_no: Text | None = None
    quantity: Qty | None = None
    unit: Text | None = None
    value_amount: Money | None = None
    value_state: State | None = None
    depreciation_amount: Money | None = None
    depreciation_state: State | None = None


class AcceptanceIn(Strict):
    expected_version: int = Field(ge=1)
    accepted: bool


class LineageIn(Scoped):
    source_entity_id: UUID
    output_entity_id: UUID
    run_id: UUID | None = None
    lineage_type: Literal["made_from", "derived_from", "split_from", "merged_into"]
    quantity: Qty | None = None
    unit: Text | None = None


# ---------------------------------------------------------------- workflow
class IntakeIn(Scoped):
    intake_kind: Literal["idea", "capital", "request", "problem"]
    title: Text
    description: Text | None = None
    submitted_by_entity_id: UUID | None = None
    received_at: AwareDatetime | None = None


class TriageIn(Strict):
    decision: Literal["accept", "reject", "defer", "merge"]
    reason: Text
    merged_into_intake_id: UUID | None = None


class BscTarget(Strict):
    title: Text
    metric: Literal["nva", "runs_done", "project_intervention_share", "manual"] = "manual"
    target: Decimal
    unit: Text | None = None
    direction: Literal["up", "down"] = "up"
    actual: Decimal | None = None


class Bsc(Strict):
    financial: list[BscTarget] = []
    customer: list[BscTarget] = []
    process: list[BscTarget] = []
    learning: list[BscTarget] = []


class Dimensions(Strict):
    boundary: str | None = None
    roles: str | None = None
    structure: str | None = None
    flow: str | None = None
    time: str | None = None
    authority: str | None = None
    capacity: str | None = None
    feedback: str | None = None


class ValueCaseIn(Scoped):
    case_kind: Literal["initiative", "arrangement"]
    intake_id: UUID | None = None
    parent_case_id: UUID | None = None
    title: Text
    description: Text | None = None
    dimensions: Dimensions = Dimensions()
    bsc: Bsc = Bsc()
    expected_nva: int | None = None


class ValueCaseChange(Change):
    title: Text | None = None
    description: Text | None = None
    parent_case_id: UUID | None = None
    dimensions: Dimensions | None = None
    bsc: Bsc | None = None
    expected_nva: int | None = None


class StepIn(Strict):
    expected_version: int = Field(ge=1)


class AllocationIn(Write):
    value_case_id: UUID
    entity_id: UUID
    process_entity_id: UUID
    capability_id: UUID | None = None
    planned_quantity: Annotated[Decimal, Field(gt=0)] | None = None
    unit: Text | None = None
    is_external: bool = False


class Share(Strict):
    entity_id: UUID
    share: Annotated[Decimal, Field(gt=0, le=1)]


class EffectIn(Scoped):
    value_case_id: UUID | None = None
    run_id: UUID | None = None
    beneficiary_entity_id: UUID | None = None
    title: Text
    effect_kind: Literal["value_created", "process_gain", "shortfall_cost", "opportunity", "threat", "strength", "weakness"]
    value_concept: Literal["created", "added", "intrinsic", "inherited", "net", "reward_worthy"] | None = None
    amount: Money | None = None
    baseline_from: AwareDatetime | None = None
    baseline_to: AwareDatetime | None = None
    boundary_key: Text | None = None
    origin: Literal["internal", "external"] = "internal"
    attribution: list[Share] = []
    evidence_id: UUID | None = None


class EffectDecision(Strict):
    expected_version: int = Field(ge=1)
    accept: bool
    reason: Text
    beneficiary_entity_id: UUID | None = None
    baseline_from: AwareDatetime | None = None
    baseline_to: AwareDatetime | None = None
    boundary_key: Text | None = None
    evidence_id: UUID | None = None


class RewardIn(Strict):
    value_case_id: UUID
    effect_id: UUID
    recipient_entity_id: UUID
    coin_amount: Annotated[Decimal, Field(gt=0)]
    basis: Text


# ----------------------------------------------------------------- control
class VoidIn(Strict):
    table: Text
    id: UUID
    reason: Text
    company_id: UUID | None = None
    evidence_id: UUID | None = None


class TaxonomyChangeIn(Strict):
    op: Literal["add", "rename"]
    reason: Text
    company_id: UUID | None = None
    parent_id: UUID | None = None
    concept_id: UUID | None = None
    expected_version: int | None = None
    code: Text | None = None
    name_fa: Text
    name_en: Text | None = None
    definition: Text | None = None


class Decision(Strict):
    expected_version: int = Field(ge=1)
    approve: bool
    reason: Text


class InterventionIn(Strict):
    target_table: Literal["process_run", "process_def"]
    target_id: UUID
    intervention_type: Literal["process", "project"]
    intervention_depth: int = Field(ge=1, le=3)
    reason: Text
    evidence_id: UUID | None = None
    decided_at: AwareDatetime | None = None


class ConversionIn(Strict):
    expected_version: int = Field(ge=1)
    process_def_id: UUID
    process_def_expected_version: int = Field(ge=1)
    control_point: ControlPoint


# ---------------------------------------------------------------- analysis
class Affected(Strict):
    entity_id: UUID
    modifier: Decimal | None = None  # None: exposure known, size unknown


class PestelIn(Scoped):
    pestel_factor: Literal["P", "E", "S", "T", "En", "L"]
    title: Text
    description: Text | None = None
    severity: int | None = Field(None, ge=1, le=5)
    evidence_id: UUID | None = None
    method: Text
    source: Text
    reliability: Literal["A", "B", "C", "D"]
    affected: list[Affected] = []


class SwotItem(Strict):
    quadrant: Literal["S", "W", "O", "T"]
    title: Text
    amount: Money | None = None


class SwotIn(Strict):
    value_case_id: UUID
    items: list[SwotItem] = Field(min_length=1)


class VrioIn(Scoped):
    entity_id: UUID
    valuable: bool
    rare: bool
    inimitable: bool
    organized: bool
    method: Text
    source: Text
    reliability: Literal["A", "B", "C", "D"]


# ------------------------------------------------------------------- admin
class CompanyIn(Write):
    name: Text
    kind: Literal["holding", "subsidiary"] = "subsidiary"


class CompanyChange(Change):
    name: Text | None = None


class UserIn(Strict):
    username: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{3,64}$", to_lower=True)]
    full_name: Text
    password: str
    entity_id: UUID | None = None
    clearance: int = Field(0, ge=0, le=3)


class UserChange(Strict):
    full_name: Text | None = None
    password: str | None = None
    entity_id: UUID | None = None
    clearance: int | None = Field(None, ge=0, le=3)
    is_active: bool | None = None


class RoleIn(Strict):
    company_id: UUID | None = None
    role: Literal["holding_admin", "company_admin", "registrar", "approver", "analyst", "viewer"]


class RuleChange(Change):
    value: dict[str, Any]
    status: Literal["undefined", "defined"]


class LoginIn(Strict):
    username: str = Field(max_length=100)
    password: str = Field(max_length=200)
