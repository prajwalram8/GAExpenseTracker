"""Built-in categories and UAE-aware priority-ordered starter categorization rules."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

EntryKind = Literal[
    "EXPENSE",
    "REFUND",
    "FEE_INTEREST",
    "CARD_PAYMENT",
    "EPP_ADJUSTMENT",
    "CASHBACK",
    "INCOME",
    "TRANSFER",
]

ENTRY_KINDS: tuple[str, ...] = (
    "EXPENSE",
    "REFUND",
    "FEE_INTEREST",
    "CARD_PAYMENT",
    "EPP_ADJUSTMENT",
    "CASHBACK",
    "INCOME",
    "TRANSFER",
)


@dataclass(frozen=True)
class DefaultCategorySpec:
    slug: str
    name: str
    default_entry_kind: EntryKind
    color_hex: str
    is_spend: bool
    is_system: bool = True


@dataclass(frozen=True)
class DefaultRuleSpec:
    name: str
    priority: int
    match_field: Literal["description", "bank_name", "reference"]
    match_type: Literal["contains", "regex", "starts_with", "exact"]
    pattern: str
    direction: Literal["any", "debit", "credit"]
    category_slug: str
    entry_kind: EntryKind
    merchant_normalized: str | None = None
    bank_filter: str | None = None


DEFAULT_CATEGORIES: tuple[DefaultCategorySpec, ...] = (
    DefaultCategorySpec("groceries", "Groceries", "EXPENSE", "#15803d", True),
    DefaultCategorySpec("dining_delivery", "Dining & Delivery", "EXPENSE", "#ea580c", True),
    DefaultCategorySpec("utilities_telecom", "Utilities & Telecom", "EXPENSE", "#0284c7", True),
    DefaultCategorySpec("transport_rta", "Transport & RTA", "EXPENSE", "#0d9488", True),
    DefaultCategorySpec("subscriptions_cloud", "Subscriptions & Cloud", "EXPENSE", "#4f46e5", True),
    DefaultCategorySpec("travel_airlines", "Travel & Airlines", "EXPENSE", "#1d4ed8", True),
    DefaultCategorySpec("shopping_retail", "Shopping & Retail", "EXPENSE", "#d97706", True),
    DefaultCategorySpec("healthcare_pharmacy", "Healthcare & Pharmacy", "EXPENSE", "#e11d48", True),
    DefaultCategorySpec("services_entertainment", "Services & Entertainment", "EXPENSE", "#a21caf", True),
    DefaultCategorySpec("fees_interest", "Fees & Interest", "FEE_INTEREST", "#991b1b", True),
    DefaultCategorySpec("card_payment", "Card Payment", "CARD_PAYMENT", "#475467", False),
    DefaultCategorySpec("epp_adjustment", "EPP / Installment Adjustment", "EPP_ADJUSTMENT", "#64748b", False),
    DefaultCategorySpec("cashback_rewards", "Cashback & Rewards", "CASHBACK", "#0f766e", False),
    DefaultCategorySpec("income", "Income & Payroll", "INCOME", "#166534", False),
    DefaultCategorySpec("transfer", "Internal Transfer", "TRANSFER", "#525d68", False),
    DefaultCategorySpec("uncategorized", "Uncategorized", "EXPENSE", "#64748b", True),
)


DEFAULT_RULES: tuple[DefaultRuleSpec, ...] = (
    # --- Priority 10: Non-spend credit-card mechanics & transfers ---
    DefaultRuleSpec(
        name="Credit Card Bill Payments",
        priority=10,
        match_field="description",
        match_type="regex",
        pattern=r"(?:payment\s+received|direct\s+debit\.?payment|inward\s+(?:ipp\s+cc|payment)|online\s+payment\s+thank\s+you|payments?\s+received\s+thru)",
        direction="credit",
        category_slug="card_payment",
        entry_kind="CARD_PAYMENT",
        merchant_normalized="Card Payment",
    ),
    DefaultRuleSpec(
        name="EPP & Installment Transfers",
        priority=10,
        match_field="description",
        match_type="regex",
        pattern=r"(?:installment\s+funds\s+transfer|epp\s+cr\s+adjustment|full\s+balance\s+ipp)",
        direction="any",
        category_slug="epp_adjustment",
        entry_kind="EPP_ADJUSTMENT",
        merchant_normalized="EPP Installment Adjustment",
    ),
    DefaultRuleSpec(
        name="Cashback & Loyalty Redemptions",
        priority=10,
        match_field="description",
        match_type="regex",
        pattern=r"(?:loyalty\s+points\s+redemption|fab\s+rewards\s+redemption|cashback\s+reward|rebate)",
        direction="credit",
        category_slug="cashback_rewards",
        entry_kind="CASHBACK",
        merchant_normalized="Cashback Redemption",
    ),
    DefaultRuleSpec(
        name="Internal Bank Transfers",
        priority=12,
        match_field="description",
        match_type="regex",
        pattern=r"(?:transfer\s+from\s+savings|internal\s+transfer)",
        direction="any",
        category_slug="transfer",
        entry_kind="TRANSFER",
        merchant_normalized="Internal Transfer",
    ),
    DefaultRuleSpec(
        name="Payroll & Salary Credits",
        priority=15,
        match_field="description",
        match_type="regex",
        pattern=r"(?:direct\s+deposit|payroll|salary\s+credit|gehalt|client\s+invoice)",
        direction="credit",
        category_slug="income",
        entry_kind="INCOME",
    ),
    # --- Priority 20: Fees & Interest ---
    DefaultRuleSpec(
        name="Bank Fees & Finance Charges",
        priority=20,
        match_field="description",
        match_type="regex",
        pattern=r"(?:annual\s+fee|finance\s+charges?|interest\s+on\s+purchases|installment\s+conversion\s+fee|process\s+fee)",
        direction="debit",
        category_slug="fees_interest",
        entry_kind="FEE_INTEREST",
    ),
    # --- Priority 45-55: Specific UAE & Global Merchants ---
    DefaultRuleSpec(
        name="Deliveroo Plus Subscription",
        priority=45,
        match_field="description",
        match_type="contains",
        pattern="deliveroo plus",
        direction="debit",
        category_slug="subscriptions_cloud",
        entry_kind="EXPENSE",
        merchant_normalized="Deliveroo Plus",
    ),
    DefaultRuleSpec(
        name="Amazon Prime Subscription",
        priority=45,
        match_field="description",
        match_type="contains",
        pattern="amazon prime",
        direction="debit",
        category_slug="subscriptions_cloud",
        entry_kind="EXPENSE",
        merchant_normalized="Amazon Prime",
    ),
    DefaultRuleSpec(
        name="Amazon Grocery & Now",
        priority=45,
        match_field="description",
        match_type="regex",
        pattern=r"amazon\s+(?:grocery|now)",
        direction="debit",
        category_slug="groceries",
        entry_kind="EXPENSE",
        merchant_normalized="Amazon Grocery",
    ),
    DefaultRuleSpec(
        name="Groceries — Carrefour",
        priority=50,
        match_field="description",
        match_type="contains",
        pattern="carrefour",
        direction="debit",
        category_slug="groceries",
        entry_kind="EXPENSE",
        merchant_normalized="Carrefour",
    ),
    DefaultRuleSpec(
        name="Groceries — Grandiose",
        priority=50,
        match_field="description",
        match_type="contains",
        pattern="grandiose",
        direction="debit",
        category_slug="groceries",
        entry_kind="EXPENSE",
        merchant_normalized="Grandiose",
    ),
    DefaultRuleSpec(
        name="Groceries — Kibsons & FreshToHome",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:kibsons|freshtohome|whole\s+foods|spinneys|lulu|supermarket|hypermarket|grocery|market)",
        direction="debit",
        category_slug="groceries",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Food Delivery — Deliveroo",
        priority=50,
        match_field="description",
        match_type="contains",
        pattern="deliveroo",
        direction="debit",
        category_slug="dining_delivery",
        entry_kind="EXPENSE",
        merchant_normalized="Deliveroo",
    ),
    DefaultRuleSpec(
        name="Food Delivery — Talabat",
        priority=50,
        match_field="description",
        match_type="contains",
        pattern="talabat",
        direction="debit",
        category_slug="dining_delivery",
        entry_kind="EXPENSE",
        merchant_normalized="Talabat",
    ),
    DefaultRuleSpec(
        name="Cafes & Restaurants",
        priority=55,
        match_field="description",
        match_type="regex",
        pattern=r"(?:coffee|cafe|caffe|bistro|restaurant|costa|starbucks|grill)",
        direction="debit",
        category_slug="dining_delivery",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Utilities — DEWA & District Cooling",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:dubai\s+electricity|dewa|emirates\s+district\s+cool|empower|power\s*&\s*light|utility)",
        direction="debit",
        category_slug="utilities_telecom",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Telecom — e& / Etisalat / du",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:e&\s+digital|etisalat|\btelecom\b|\bdu\s+bill)",
        direction="debit",
        category_slug="utilities_telecom",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Transport — RTA, Careem & Fuel",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:dubai\s+metro|\brta\b|careem|uber|salik|eppco|enoc|adnoc|metro\s+transit)",
        direction="debit",
        category_slug="transport_rta",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Subscriptions & Cloud Services",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:netflix|spotify|apple\.com/bill|google|digitalocean|cloud\s+(?:hosting|service)|openai|anthropic|claude)",
        direction="debit",
        category_slug="subscriptions_cloud",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Travel & Airlines",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:emirates\s+airlines|etihad|flydubai|airlines|hotel|booking\.com|airbnb)",
        direction="debit",
        category_slug="travel_airlines",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Shopping — Amazon",
        priority=55,
        match_field="description",
        match_type="contains",
        pattern="amazon",
        direction="debit",
        category_slug="shopping_retail",
        entry_kind="EXPENSE",
        merchant_normalized="Amazon",
    ),
    DefaultRuleSpec(
        name="Shopping — Tabby & Retail",
        priority=55,
        match_field="description",
        match_type="regex",
        pattern=r"(?:tabby|\bnoon\b|ikea|bookstore|online\s+shop)",
        direction="debit",
        category_slug="shopping_retail",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Healthcare & Pharmacy",
        priority=50,
        match_field="description",
        match_type="regex",
        pattern=r"(?:pharmacy|life\s+group|clinic|hospital|medical)",
        direction="debit",
        category_slug="healthcare_pharmacy",
        entry_kind="EXPENSE",
    ),
    DefaultRuleSpec(
        name="Entertainment, Laundry & Gov Services",
        priority=55,
        match_field="description",
        match_type="regex",
        pattern=r"(?:cinema|vox\s+cinemas|laundryheap|ministry\s+of\s+interior|smart\s+dubai|government)",
        direction="debit",
        category_slug="services_entertainment",
        entry_kind="EXPENSE",
    ),
    # --- Priority 80: Generic Merchant Refunds (Credit Card) ---
    DefaultRuleSpec(
        name="Merchant Refunds",
        priority=80,
        match_field="description",
        match_type="regex",
        pattern=r"(?:refund|reversal|credit\s+note)",
        direction="credit",
        category_slug="shopping_retail",
        entry_kind="REFUND",
    ),
)
