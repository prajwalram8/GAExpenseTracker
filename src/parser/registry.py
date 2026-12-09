"""Stage 2: Bank adapter detection and registry with fallback to GenericTableParser."""

from __future__ import annotations

import pdfplumber

from parser.adapters.base import BaseStatementParser
from parser.adapters.cbd import CBDStatementParser
from parser.adapters.enbd import ENBDStatementParser
from parser.adapters.fab import FABStatementParser
from parser.adapters.generic import GenericTableParser
from parser.adapters.mashreq import MashreqStatementParser
from parser.models import ParsedStatement


class ParserRegistry:
    """Ordered registry of bank-specific statement parsers with a generic fallback."""

    def __init__(
        self,
        adapters: list[BaseStatementParser] | None = None,
        fallback: BaseStatementParser | None = None,
    ) -> None:
        self._adapters: list[BaseStatementParser] = list(adapters or [])
        self._fallback: BaseStatementParser = fallback or GenericTableParser()

    @classmethod
    def with_default_adapters(cls) -> ParserRegistry:
        """Create a registry pre-loaded with all built-in bank adapters."""
        return cls(
            adapters=[
                CBDStatementParser(),
                ENBDStatementParser(),
                FABStatementParser(),
                MashreqStatementParser(),
            ]
        )

    def register(self, adapter: BaseStatementParser) -> None:
        """Register a bank-specific adapter (checked in registration order)."""
        if not isinstance(adapter, BaseStatementParser):
            raise TypeError(
                "Registered parser must inherit from BaseStatementParser."
            )
        self._adapters.append(adapter)

    @property
    def adapters(self) -> tuple[BaseStatementParser, ...]:
        """Return registered bank-specific adapters in priority order."""
        return tuple(self._adapters)

    @property
    def fallback(self) -> BaseStatementParser:
        """Return the fallback parser used when no bank-specific adapter matches."""
        return self._fallback

    def resolve(self, first_page_text: str) -> BaseStatementParser:
        """Return the first matching registered adapter, or the fallback parser."""
        for adapter in self._adapters:
            if adapter.detect(first_page_text):
                return adapter
        return self._fallback

    def parse(self, first_page_text: str, pdf: pdfplumber.PDF) -> ParsedStatement:
        """Resolve the best parser for the statement and parse the open PDF."""
        adapter = self.resolve(first_page_text)
        return adapter.parse(pdf)
