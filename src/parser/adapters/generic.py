"""Stage 3: Generic fallback coordinate-aware PDF statement table parser."""

from __future__ import annotations

from decimal import Decimal

from parser.adapters.template import BankTemplateConfig, TemplateStatementParser
from parser.models import DecimalFormat, StatementType


class GenericTableParser(TemplateStatementParser):
    """Fallback coordinate-aware PDF bank statement table parser."""

    name: str = "generic_table"

    def __init__(
        self,
        *,
        header_margin_pt: Decimal = Decimal("50"),
        footer_margin_pt: Decimal = Decimal("55"),
        line_tolerance_pt: Decimal = Decimal("3.0"),
        statement_type: StatementType = "checking",
        day_first: bool = True,
        decimal_format: DecimalFormat = "auto",
        credit_card_polarity: bool | None = None,
    ) -> None:
        config = BankTemplateConfig(
            name=self.name,
            statement_type=statement_type,
            day_first=day_first,
            decimal_format=decimal_format,
            credit_card_polarity=credit_card_polarity,
            header_margin_pt=header_margin_pt,
            footer_margin_pt=footer_margin_pt,
            line_tolerance_pt=line_tolerance_pt,
        )
        super().__init__(config)

    def detect(self, first_page_text: str) -> bool:
        """Fallback parser matches any text-bearing bank statement."""
        return bool(first_page_text.strip())
