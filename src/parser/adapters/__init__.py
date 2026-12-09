"""Statement parser adapter exports."""

from parser.adapters.base import BaseStatementParser
from parser.adapters.cbd import CBDStatementParser
from parser.adapters.enbd import ENBDStatementParser
from parser.adapters.fab import FABStatementParser
from parser.adapters.generic import GenericTableParser
from parser.adapters.mashreq import MashreqStatementParser
from parser.adapters.template import BankTemplateConfig, TemplateStatementParser

__all__ = [
    "BankTemplateConfig",
    "BaseStatementParser",
    "CBDStatementParser",
    "ENBDStatementParser",
    "FABStatementParser",
    "GenericTableParser",
    "MashreqStatementParser",
    "TemplateStatementParser",
]
