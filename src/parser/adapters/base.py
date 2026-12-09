"""Abstract base class for all bank statement parser adapters."""

from __future__ import annotations

from abc import ABC, abstractmethod

import pdfplumber

from parser.models import ParsedStatement


class BaseStatementParser(ABC):
    """Contract for bank-specific and generic PDF statement parsers."""

    name: str = "base"

    @abstractmethod
    def detect(self, first_page_text: str) -> bool:
        """Return True if this adapter can parse the statement based on page-1 text."""

    @abstractmethod
    def parse(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        """Parse an open pdfplumber.PDF into a normalized ParsedStatement."""
