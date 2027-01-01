'''
File:   __init__.py
Brief:  Repository package init - exports all repository classes.
Author: Mistress-Lukutar
Date:   2027-01-01
Version: v2.2.0

Repositories abstract database operations.
Each entity has its own repository.

Usage:
    from app.infrastructure.repositories import UserRepository

    db = create_connection()
    repo = UserRepository(db)
    user = repo.get_by_id(user_id)
'''
from .base import Repository
from .user_repository import UserRepository
from .session_repository import SessionRepository
from .folder_repository import FolderRepository
from .permission_repository import PermissionRepository

from .webauthn_repository import WebAuthnRepository
from .item_repository import AUDIT_CHECKS, ItemRepository
from .item_media_repository import ItemMediaRepository
from .item_text_repository import ItemTextRepository
from .album_repository import AlbumRepository
from .tags_repository import TAG_SORT_ORDERS, TAG_SORT_USAGE, TagsRepository
from .tag_implication_repository import TagImplicationRepository
from .tag_cooccurrence_repository import TagCooccurrenceRepository
from .tag_mutex_repository import TagMutexRepository
from .tag_feedback_repository import TagFeedbackRepository
from .ai_provider_repository import AiProviderRepository
from .ai_model_repository import AiModelRepository
from .ai_chat_settings_repository import AiChatSettingsRepository
from .ai_chat_repository import AiChatRepository
from .ai_agent_repository import AiAgentRepository

__all__ = [
    "Repository",
    "UserRepository",
    "SessionRepository",
    "FolderRepository",
    "PermissionRepository",
    "WebAuthnRepository",
    "ItemRepository",
    "AUDIT_CHECKS",
    "ItemMediaRepository",
    "ItemTextRepository",
    "AlbumRepository",
    "TAG_SORT_ORDERS",
    "TAG_SORT_USAGE",
    "TagsRepository",
    "TagImplicationRepository",
    "TagCooccurrenceRepository",
    "TagMutexRepository",
    "TagFeedbackRepository",
    "AiProviderRepository",
    "AiModelRepository",
    "AiChatSettingsRepository",
    "AiChatRepository",
    "AiAgentRepository",
]
