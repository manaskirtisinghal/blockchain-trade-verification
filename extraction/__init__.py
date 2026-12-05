"""Trade document GenAI extraction module (Member 2)."""

from .field_extractor import OpenAIChatClient, extract_document, to_member3_fields

__all__ = ["OpenAIChatClient", "extract_document", "to_member3_fields"]
