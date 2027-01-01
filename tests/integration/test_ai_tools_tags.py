'''
File:   test_ai_tools_tags.py
Brief:  Integration tests for the AI chat tag tools.
Author: Mistress-Lukutar
Date:   2027-01-01
Version: v2.2.0

Tool-level tests (no LLM involved): executors are called directly with a
``ToolContext``, mirroring test_ai_tools_files.py. Covers the batch
get_tag_info (bulk resolve + implications), the paged/sorted tag browse
tools (list_tags, list_child_tags, random_tags) and the tag mutations.
'''
import json

import pytest
from fastapi import HTTPException

from app.application.services.ai_chat_service import AiChatService
from app.application.services.ai_tools import (
    TOOL_REGISTRY,
    ToolContext,
    ToolError,
)
from app.application.services.tag_service import TagService
from app.config import TAG_DESCRIPTION_MAX_CHARS
from app.infrastructure.repositories import (
    FolderRepository,
    ItemRepository,
    TagCooccurrenceRepository,
    TagFeedbackRepository,
    TagImplicationRepository,
    TagMutexRepository,
    TagsRepository,
)


def _call(name: str, args: dict, user_id: int) -> dict:
    result = TOOL_REGISTRY[name].executor(args, ToolContext(user_id=user_id))
    return json.loads(result)


@pytest.fixture(scope="function")
def categories(db_connection) -> None:
    """Fresh databases have no tag categories; create two."""
    db_connection.execute(
        "INSERT OR IGNORE INTO tag_categories (id, slug, name, color, sort_order) "
        "VALUES (1, 'general', 'General', '#6b7280', 1)"
    )
    db_connection.execute(
        "INSERT OR IGNORE INTO tag_categories (id, slug, name, color, sort_order) "
        "VALUES (2, 'species', 'Species', '#22c55e', 2)"
    )
    db_connection.commit()


@pytest.fixture(scope="function")
def tag_ids(db_connection, categories, test_user) -> dict:
    """red_fox / dragon / canine with one implication: red_fox -> canine.

    dragon carries 7 real usages (live counts replaced the materialized
    tags.usage_count, so the 7 must come from actual item_tags rows)."""
    repo = TagsRepository(db_connection)
    ids = {
        "red_fox": repo.create("red_fox", 1, "a fox with red fur"),
        "dragon": repo.create("dragon", 2),
        "canine": repo.create("canine", 1),
    }
    folder = FolderRepository(db_connection).create("Tags", test_user["id"])
    for i in range(7):
        item_id = ItemRepository(db_connection).create(
            item_type="media",
            folder_id=folder,
            user_id=test_user["id"],
            title=f"dragon_{i}.jpg",
        )
        db_connection.execute(
            "INSERT INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
            (item_id, ids["dragon"]),
        )
    db_connection.commit()
    TagImplicationRepository(db_connection).create(
        ids["red_fox"], ids["canine"]
    )
    return ids


# ============================================================================
# get_tag_info (batch)
# ============================================================================

def test_get_tag_info_resolves_batch_in_one_call(
    db_connection, test_user, tag_ids
):
    result = _call(
        "get_tag_info",
        {"names": ["red_fox", "Dragon", "missing_tag", "не_тег", "red_fox"]},
        test_user["id"],
    )

    # Duplicates collapse; normalization is applied ("Dragon" -> dragon).
    assert [t["name"] for t in result["tags"]] == ["red_fox", "dragon"]
    fox, dragon = result["tags"]
    assert fox["id"] == tag_ids["red_fox"]
    assert fox["category"] == "General"
    assert fox["description"] == "a fox with red fur"
    assert fox["implies"] == ["canine"]
    # Tags without description/implications omit those keys.
    assert "description" not in dragon
    assert "implies" not in dragon
    assert dragon["usage_count"] == 7

    assert result["not_found"] == ["missing_tag"]
    # Cyrillic (outside TAG_NAME_PATTERN) is invalid, not merely missing.
    assert result["invalid"] == ["не_тег"]


def test_get_tag_info_reports_implied_by(db_connection, test_user, tag_ids):
    result = _call("get_tag_info", {"names": ["canine"]}, test_user["id"])
    assert result["tags"][0]["implied_by"] == ["red_fox"]


def test_get_tag_info_can_skip_implications(
    db_connection, test_user, tag_ids
):
    result = _call(
        "get_tag_info",
        {"names": ["red_fox", "canine"], "include_implications": False},
        test_user["id"],
    )
    assert [t["name"] for t in result["tags"]] == ["red_fox", "canine"]
    dumped = json.dumps(result)
    assert "implies" not in dumped and "implied_by" not in dumped


def test_get_tag_info_all_unknown_still_answers(db_connection, test_user, categories):
    result = _call("get_tag_info", {"names": ["ghost_tag"]}, test_user["id"])
    assert result["tags"] == []
    assert result["not_found"] == ["ghost_tag"]
    assert result["invalid"] == []


def test_get_tag_info_validates_names_argument(db_connection, test_user, categories):
    with pytest.raises(ToolError):
        _call("get_tag_info", {}, test_user["id"])
    with pytest.raises(ToolError):
        _call("get_tag_info", {"names": []}, test_user["id"])
    with pytest.raises(ToolError) as excinfo:
        _call("get_tag_info", {"names": ["a"] * 51}, test_user["id"])
    assert "batches" in str(excinfo.value)


# ============================================================================
# list_tags (browse)
# ============================================================================

def test_list_tags_orders_by_usage(db_connection, test_user, tag_ids):
    result = _call("list_tags", {}, test_user["id"])
    # dragon (7 usages) first, then the rest alphabetically.
    assert [t["name"] for t in result["tags"]][:3] == [
        "dragon", "canine", "red_fox",
    ]
    assert result["total"] == 3
    assert result["offset"] == 0
    assert "next_offset" not in result
    fox = next(t for t in result["tags"] if t["name"] == "red_fox")
    assert fox["usage_count"] == 0
    # A finder list: descriptions are get_tag_info's job, never listed here.
    assert "description" not in fox
    assert set(fox) == {"id", "name", "category", "usage_count"}


def test_list_tags_pages_results(db_connection, test_user, tag_ids):
    first = _call("list_tags", {"limit": 2}, test_user["id"])
    assert len(first["tags"]) == 2
    assert first["total"] == 3
    assert first["offset"] == 0
    assert first["next_offset"] == 2
    assert "next_offset" in first["note"]

    last = _call("list_tags", {"limit": 2, "offset": 2}, test_user["id"])
    assert len(last["tags"]) == 1
    assert "next_offset" not in last

    # Pages tile the result set without overlaps or gaps.
    names = [t["name"] for t in first["tags"] + last["tags"]]
    assert sorted(names) == ["canine", "dragon", "red_fox"]

    beyond = _call("list_tags", {"limit": 2, "offset": 9}, test_user["id"])
    assert beyond["tags"] == []
    assert beyond["total"] == 3
    assert "next_offset" not in beyond


def test_list_tags_sorts_by_name(db_connection, test_user, tag_ids):
    result = _call("list_tags", {"sort": "name"}, test_user["id"])
    assert [t["name"] for t in result["tags"]] == ["canine", "dragon", "red_fox"]
    # The filter and the sort compose: substring first, then the order.
    result = _call(
        "list_tags", {"query": "o", "sort": "name"}, test_user["id"]
    )
    assert [t["name"] for t in result["tags"]] == ["dragon", "red_fox"]


def test_list_tags_rejects_unknown_sort(db_connection, test_user, tag_ids):
    with pytest.raises(ToolError) as excinfo:
        _call("list_tags", {"sort": "random"}, test_user["id"])
    assert "usage" in str(excinfo.value) and "implications" in str(excinfo.value)


def test_list_tags_limit_caps_at_500(db_connection, test_user):
    tool = TOOL_REGISTRY["list_tags"]
    assert tool.parameters_json_schema["properties"]["limit"]["maximum"] == 500
    assert tool.result_limit > 500 * 80  # a full page of rows, never cut


def test_list_tags_full_page_survives_truncation(db_connection, test_user, categories):
    """500 compact rows run to ~36k chars - past the global TOOL_RESULT_LIMIT
    (16k), which would cut the JSON mid-page. The tag lists declare a higher
    per-result cap so the page the model asked for arrives whole."""
    db_connection.executemany(
        "INSERT INTO tags (name, category_id, description) VALUES (?, ?, ?)",
        [(f"tag_with_a_rather_long_name_{i:04d}", 1, "d" * 40) for i in range(600)],
    )
    db_connection.commit()

    tool = TOOL_REGISTRY["list_tags"]
    raw = tool.executor({"limit": 10_000}, ToolContext(user_id=test_user["id"]))
    result = json.loads(raw)
    assert len(result["tags"]) == 500  # the model's ask is clamped, not lost
    assert result["total"] == 600
    assert result["next_offset"] == 500
    assert len(raw) > AiChatService.TOOL_RESULT_LIMIT

    # The global cap alone would have truncated it; the tool's floor keeps it.
    assert AiChatService._truncate(raw).endswith("…truncated")
    assert AiChatService._truncate(raw, tool.result_limit) == raw
    # A floor below the global cap never lowers it.
    assert AiChatService._truncate("x" * 10, 5) == "x" * 10


@pytest.fixture(scope="function")
def tree_ids(db_connection, categories, test_user) -> dict:
    """A small implication tree; an edge points from the specific to the
    general tag (dog -> canine -> animal).

        animal <- canine <- dog <- shiba_inu
        animal <- feline <- cat
        canine <- corgi -> dog        (a diamond: corgi is 2 below animal)

    feline carries one usage so usage order and name order differ at level 1.
    """
    repo = TagsRepository(db_connection)
    ids = {
        name: repo.create(name, 1)
        for name in ("animal", "canine", "feline", "dog", "cat",
                     "shiba_inu", "corgi")
    }
    impl = TagImplicationRepository(db_connection)
    for child, parent in (
        ("canine", "animal"), ("feline", "animal"),
        ("dog", "canine"), ("cat", "feline"), ("shiba_inu", "dog"),
        ("corgi", "canine"), ("corgi", "dog"),
    ):
        impl.create(ids[child], ids[parent])
    item_id = ItemRepository(db_connection).create(
        item_type="media",
        folder_id=FolderRepository(db_connection).create("Tree", test_user["id"]),
        user_id=test_user["id"],
        title="cat.jpg",
    )
    db_connection.execute(
        "INSERT INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
        (item_id, ids["feline"]),
    )
    db_connection.commit()
    return ids


def test_list_tags_sorts_by_implications(db_connection, test_user, tree_ids):
    """Fewest parents (transitively implied tags) first: the most general
    concepts lead, the most specific trail; ties fall back to usage, name."""
    result = _call("list_tags", {"sort": "implications"}, test_user["id"])
    assert [t["name"] for t in result["tags"]] == [
        # 0 parents            1 parent (feline used once, so first)
        "animal",             "feline", "canine",
        # 2 parents            3 parents
        "cat", "dog",         "corgi", "shiba_inu",
    ]


# ============================================================================
# list_child_tags (children by implications)
# ============================================================================

def test_list_child_tags_direct_children(db_connection, test_user, tree_ids):
    result = _call("list_child_tags", {"tag": "Animal"}, test_user["id"])
    assert result["parent"] == "animal"
    assert [t["name"] for t in result["tags"]] == ["feline", "canine"]
    assert result["total"] == 2
    # Depth is constant for a direct-children listing, so it is not repeated.
    assert all("depth" not in t for t in result["tags"])
    assert set(result["tags"][0]) == {"id", "name", "category", "usage_count"}

    result = _call("list_child_tags", {"tag": "canine"}, test_user["id"])
    assert [t["name"] for t in result["tags"]] == ["corgi", "dog"]


def test_list_child_tags_descends_with_depth(db_connection, test_user, tree_ids):
    result = _call(
        "list_child_tags", {"tag": "animal", "depth": 5}, test_user["id"]
    )
    # Direct children first, then grandchildren, ...; corgi is reachable at
    # depth 2 (via canine) and 3 (via dog) and is listed once, at its
    # shortest distance.
    assert [(t["name"], t["depth"]) for t in result["tags"]] == [
        ("feline", 1), ("canine", 1),
        ("cat", 2), ("corgi", 2), ("dog", 2),
        ("shiba_inu", 3),
    ]
    assert result["total"] == 6

    shallow = _call("list_child_tags", {"tag": "animal", "depth": 2}, test_user["id"])
    assert [t["name"] for t in shallow["tags"]] == [
        "feline", "canine", "cat", "corgi", "dog",
    ]
    assert shallow["total"] == 5


def test_list_child_tags_sorts_within_depth(db_connection, test_user, tree_ids):
    # Level 2 of the tree: cat and dog have 2 parents each, corgi has 3 - the
    # implications order pushes the most specific one to the back.
    result = _call(
        "list_child_tags", {"tag": "animal", "depth": 2, "sort": "implications"},
        test_user["id"],
    )
    assert [t["name"] for t in result["tags"]] == [
        "feline", "canine", "cat", "dog", "corgi",
    ]

    # Name order is independent of usage: canine before feline.
    result = _call(
        "list_child_tags", {"tag": "animal", "sort": "name"}, test_user["id"]
    )
    assert [t["name"] for t in result["tags"]] == ["canine", "feline"]


def test_list_child_tags_pages_results(db_connection, test_user, tree_ids):
    first = _call(
        "list_child_tags", {"tag": "animal", "depth": 5, "limit": 4},
        test_user["id"],
    )
    assert len(first["tags"]) == 4
    assert first["total"] == 6
    assert first["next_offset"] == 4

    last = _call(
        "list_child_tags", {"tag": "animal", "depth": 5, "limit": 4, "offset": 4},
        test_user["id"],
    )
    # ...so page two is the rest of level 2 plus level 3.
    assert [t["name"] for t in last["tags"]] == ["dog", "shiba_inu"]
    assert "next_offset" not in last


def test_list_child_tags_validates_arguments(db_connection, test_user, tree_ids):
    with pytest.raises(ToolError) as excinfo:
        _call("list_child_tags", {"tag": "ghost_tag"}, test_user["id"])
    assert "unknown tag" in str(excinfo.value)
    with pytest.raises(ToolError):
        _call("list_child_tags", {}, test_user["id"])
    with pytest.raises(ToolError):
        _call("list_child_tags", {"tag": "animal", "sort": "bogus"}, test_user["id"])

    tool = TOOL_REGISTRY["list_child_tags"]
    assert tool.category == "tags"
    assert tool.confirmation == "none"
    assert tool.parameters_json_schema["properties"]["limit"]["maximum"] == 500


# ============================================================================
# random_tags (seeded sample)
# ============================================================================

def test_random_tags_seed_replays_the_sample(db_connection, test_user, tree_ids):
    first = _call("random_tags", {"count": 4, "seed": 7}, test_user["id"])
    again = _call("random_tags", {"count": 4, "seed": 7}, test_user["id"])
    assert [t["name"] for t in first["tags"]] == [t["name"] for t in again["tags"]]
    assert first["seed"] == 7
    assert first["total"] == 4
    assert first["pool_total"] == 7
    assert "next_offset" not in first

    # Another seed is another draw (order included).
    other = _call("random_tags", {"count": 7, "seed": 8}, test_user["id"])
    full = _call("random_tags", {"count": 7, "seed": 7}, test_user["id"])
    assert [t["name"] for t in other["tags"]] != [t["name"] for t in full["tags"]]
    assert sorted(t["name"] for t in other["tags"]) == sorted(
        t["name"] for t in full["tags"]
    )


def test_random_tags_without_seed_draws_fresh(db_connection, test_user, tree_ids):
    result = _call("random_tags", {"count": 3}, test_user["id"])
    assert len(result["tags"]) == 3
    assert isinstance(result["seed"], int)
    # The echoed seed replays exactly this draw.
    replay = _call(
        "random_tags", {"count": 3, "seed": result["seed"]}, test_user["id"]
    )
    assert [t["name"] for t in replay["tags"]] == [t["name"] for t in result["tags"]]


def test_random_tags_scopes_to_category(db_connection, test_user, tag_ids):
    result = _call(
        "random_tags", {"category": "Species", "count": 5, "seed": 1}, test_user["id"]
    )
    assert [t["name"] for t in result["tags"]] == ["dragon"]
    assert result["total"] == 1
    assert result["pool_total"] == 1

    with pytest.raises(ToolError):
        _call("random_tags", {"category": "nope"}, test_user["id"])


def test_random_tags_pages_the_same_sample(db_connection, test_user, tree_ids):
    whole = _call("random_tags", {"count": 6, "seed": 3}, test_user["id"])
    pages = []
    offset = 0
    while True:
        page = _call(
            "random_tags", {"count": 6, "seed": 3, "limit": 2, "offset": offset},
            test_user["id"],
        )
        pages.extend(page["tags"])
        assert page["total"] == 6
        if "next_offset" not in page:
            break
        assert "seed" in page["note"]
        offset = page["next_offset"]

    assert [t["name"] for t in pages] == [t["name"] for t in whole["tags"]]


def test_random_tags_empty_pool(db_connection, test_user, categories):
    db_connection.execute(
        "INSERT INTO tag_categories (id, slug, name, color, sort_order) "
        "VALUES (3, 'empty', 'Empty', '#000000', 3)"
    )
    db_connection.commit()
    result = _call("random_tags", {"category": "empty", "seed": 1}, test_user["id"])
    assert result["tags"] == []
    assert result["total"] == 0
    assert result["pool_total"] == 0


def test_list_tags_substring_filter(db_connection, test_user, tag_ids):
    result = _call("list_tags", {"query": "fox"}, test_user["id"])
    assert [t["name"] for t in result["tags"]] == ["red_fox"]
    assert result["total"] == 1


def test_list_tags_category_filter(db_connection, test_user, tag_ids):
    by_slug = _call("list_tags", {"category": "species"}, test_user["id"])
    assert [t["name"] for t in by_slug["tags"]] == ["dragon"]

    # Category may also be given by display name.
    by_name = _call("list_tags", {"category": "Species"}, test_user["id"])
    assert [t["name"] for t in by_name["tags"]] == ["dragon"]

    with pytest.raises(ToolError) as excinfo:
        _call("list_tags", {"category": "nope"}, test_user["id"])
    assert "not found" in str(excinfo.value)


# ============================================================================
# set_tag_descriptions (bulk write)
# ============================================================================

def test_set_tag_descriptions_writes_and_clears(db_connection, test_user, tag_ids):
    result = _call(
        "set_tag_descriptions",
        {"updates": [
            {"name": "red_fox", "description": "A fox. See also [[canine]]."},
            {"name": "dragon", "description": ""},  # empty string clears
        ]},
        test_user["id"],
    )

    by_name = {u["name"]: u for u in result["updated"]}
    assert set(by_name) == {"red_fox", "dragon"}
    assert by_name["red_fox"]["chars"] == len("A fox. See also [[canine]].")
    repo = TagsRepository(db_connection)
    assert repo.get_by_id(tag_ids["red_fox"])["description"] == \
        "A fox. See also [[canine]]."
    # "Dragon" normalized to dragon; clearing writes the empty string.
    assert repo.get_by_id(tag_ids["dragon"])["description"] == ""


def test_set_tag_descriptions_dedupes_last_write_wins(
    db_connection, test_user, tag_ids
):
    result = _call(
        "set_tag_descriptions",
        {"updates": [
            {"name": "red_fox", "description": "first"},
            {"name": "Red Fox", "description": "second"},
        ]},
        test_user["id"],
    )
    assert len(result["updated"]) == 1
    assert TagsRepository(db_connection).get_by_id(
        tag_ids["red_fox"]
    )["description"] == "second"


def test_set_tag_descriptions_unknown_name_writes_nothing(
    db_connection, test_user, tag_ids
):
    with pytest.raises(ToolError) as excinfo:
        _call(
            "set_tag_descriptions",
            {"updates": [
                {"name": "red_fox", "description": "should not persist"},
                {"name": "ghost_tag", "description": "boo"},
            ]},
            test_user["id"],
        )
    assert "ghost_tag" in str(excinfo.value)
    assert TagsRepository(db_connection).get_by_id(
        tag_ids["red_fox"]
    )["description"] == "a fox with red fur"


def test_set_tag_descriptions_invalid_name_writes_nothing(
    db_connection, test_user, tag_ids
):
    with pytest.raises(ToolError) as excinfo:
        _call(
            "set_tag_descriptions",
            {"updates": [{"name": "не_тег", "description": "x"}]},
            test_user["id"],
        )
    assert "invalid" in str(excinfo.value)


def test_set_tag_descriptions_validates_arguments(db_connection, test_user, categories):
    with pytest.raises(ToolError):
        _call("set_tag_descriptions", {}, test_user["id"])
    with pytest.raises(ToolError):
        _call("set_tag_descriptions", {"updates": []}, test_user["id"])
    with pytest.raises(ToolError):
        _call("set_tag_descriptions", {"updates": [{"name": "x"}]}, test_user["id"])
    with pytest.raises(ToolError):
        _call(
            "set_tag_descriptions",
            {"updates": [{"name": "x", "description": 5}]},
            test_user["id"],
        )
    with pytest.raises(ToolError) as excinfo:
        _call(
            "set_tag_descriptions",
            {"updates": [{"name": f"t{i}", "description": "x"} for i in range(26)]},
            test_user["id"],
        )
    assert "batches" in str(excinfo.value)


def test_set_tag_descriptions_rejects_oversized(db_connection, test_user, tag_ids):
    with pytest.raises(ToolError) as excinfo:
        _call(
            "set_tag_descriptions",
            {"updates": [
                {"name": "red_fox", "description": "x" * (TAG_DESCRIPTION_MAX_CHARS + 1)}
            ]},
            test_user["id"],
        )
    assert "too long" in str(excinfo.value)


def test_tag_service_update_tag_rejects_oversized(db_connection, tag_ids):
    service = TagService(tags_repo=TagsRepository(db_connection))
    with pytest.raises(HTTPException) as excinfo:
        service.update_tag(
            tag_ids["canine"], description="x" * (TAG_DESCRIPTION_MAX_CHARS + 1)
        )
    assert excinfo.value.status_code == 400
    # The previous description survives a rejected write.
    assert TagsRepository(db_connection).get_by_id(
        tag_ids["canine"]
    )["description"] == ""


# ============================================================================
# record_tag_feedback (batch write, confirmation=always)
# ============================================================================

def _make_item(db_connection, test_user, test_folder) -> str:
    return ItemRepository(db_connection).create(
        item_type="media",
        folder_id=test_folder,
        user_id=test_user["id"],
        title="img.png",
    )


def _seed_suggestions(db_connection, test_user, test_folder, tag_ids) -> str:
    """Item tagged canine; canine co-occurs with red_fox > dragon > forest."""
    from app.application.services.tag_suggestion_service import TagSuggestionService

    # The shared tag_ids fixture stays minimal (list_tags tests assert its
    # size); the suggestion set needs one extra tag created here.
    tag_ids = dict(tag_ids)
    tag_ids["forest"] = TagsRepository(db_connection).create("forest", 1)

    item_id = _make_item(db_connection, test_user, test_folder)
    TagService(
        TagsRepository(db_connection),
        TagImplicationRepository(db_connection),
        TagCooccurrenceRepository(db_connection),
        TagMutexRepository(db_connection),
    ).add_tag_to_item(item_id, tag_ids["canine"])
    TagCooccurrenceRepository(db_connection).update_deltas(
        [
            (tag_ids["canine"], tag_ids["red_fox"]),
            (tag_ids["canine"], tag_ids["dragon"]),
            (tag_ids["canine"], tag_ids["forest"]),
        ],
        [],
    )
    return item_id


def _suggestion_names(db_connection, item_id) -> list:
    from app.application.services.tag_suggestion_service import TagSuggestionService

    service = TagSuggestionService(
        cooccurrence_repo=TagCooccurrenceRepository(db_connection),
        tags_repo=TagsRepository(db_connection),
        mutex_repo=TagMutexRepository(db_connection),
        feedback_repo=TagFeedbackRepository(db_connection),
    )
    return [t["name"] for t in service.get_suggestions_for_item(item_id)]


def test_record_tag_feedback_writes_batch(db_connection, test_user, test_folder, tag_ids):
    item_id = _make_item(db_connection, test_user, test_folder)
    result = _call(
        "record_tag_feedback",
        {
            "item_id": item_id,
            "decisions": [
                {"tag_id": tag_ids["red_fox"], "outcome": "accepted"},
                {"tag_id": tag_ids["dragon"], "outcome": "rejected"},
            ],
        },
        test_user["id"],
    )

    by_tag = {r["tag"]: r["outcome"] for r in result["recorded"]}
    assert by_tag == {"red_fox": "accepted", "dragon": "rejected"}

    repo = TagFeedbackRepository(db_connection)
    assert repo.get_stats(tag_ids["red_fox"]) == (1, 0)
    assert repo.get_stats(tag_ids["dragon"]) == (0, 1)
    # Only the rejection lands on the per-item blocklist.
    assert repo.get_rejected_tag_ids_for_item(item_id) == [tag_ids["dragon"]]


def test_record_tag_feedback_dedupes_last_write_wins(
    db_connection, test_user, test_folder, tag_ids
):
    item_id = _make_item(db_connection, test_user, test_folder)
    result = _call(
        "record_tag_feedback",
        {
            "item_id": item_id,
            "decisions": [
                {"tag_id": tag_ids["dragon"], "outcome": "accepted"},
                {"tag_id": tag_ids["dragon"], "outcome": "rejected"},
            ],
        },
        test_user["id"],
    )

    assert [r["outcome"] for r in result["recorded"]] == ["rejected"]
    repo = TagFeedbackRepository(db_connection)
    assert repo.get_stats(tag_ids["dragon"]) == (0, 1)


def test_record_tag_feedback_rejected_hidden_from_suggestions(
    db_connection, test_user, test_folder, tag_ids
):
    item_id = _seed_suggestions(db_connection, test_user, test_folder, tag_ids)
    assert set(_suggestion_names(db_connection, item_id)) == \
        {"red_fox", "dragon", "forest"}

    _call(
        "record_tag_feedback",
        {
            "item_id": item_id,
            "decisions": [{"tag_id": tag_ids["dragon"], "outcome": "rejected"}],
        },
        test_user["id"],
    )

    assert set(_suggestion_names(db_connection, item_id)) == \
        {"red_fox", "forest"}


def test_record_tag_feedback_is_scoped_to_item(
    db_connection, test_user, test_folder, tag_ids
):
    item_a = _seed_suggestions(db_connection, test_user, test_folder, tag_ids)
    item_b = _seed_suggestions(db_connection, test_user, test_folder, tag_ids)

    _call(
        "record_tag_feedback",
        {
            "item_id": item_a,
            "decisions": [{"tag_id": tag_ids["dragon"], "outcome": "rejected"}],
        },
        test_user["id"],
    )

    assert "dragon" not in _suggestion_names(db_connection, item_a)
    assert "dragon" in _suggestion_names(db_connection, item_b)


def test_record_tag_feedback_validates_arguments(
    db_connection, test_user, test_folder, categories
):
    tool = TOOL_REGISTRY["record_tag_feedback"]
    assert tool.category == "tags"
    assert tool.confirmation == "always"

    real_item = _make_item(db_connection, test_user, test_folder)
    repo = TagsRepository(db_connection)
    dragon = repo.create("dragon", 1)

    with pytest.raises(ToolError):
        _call("record_tag_feedback", {"decisions": []}, test_user["id"])
    with pytest.raises(ToolError):
        _call(
            "record_tag_feedback",
            {"item_id": real_item, "decisions": []},
            test_user["id"],
        )
    with pytest.raises(ToolError) as excinfo:
        _call(
            "record_tag_feedback",
            {
                "item_id": real_item,
                "decisions": [
                    {"tag_id": dragon, "outcome": "rejected"}
                ] * 51,
            },
            test_user["id"],
        )
    assert "50" in str(excinfo.value)
    with pytest.raises(ToolError):
        _call(
            "record_tag_feedback",
            {
                "item_id": real_item,
                "decisions": [{"tag_id": dragon, "outcome": "bogus"}],
            },
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call(
            "record_tag_feedback",
            {
                "item_id": real_item,
                "decisions": [{"tag_id": "dragon", "outcome": "rejected"}],
            },
            test_user["id"],
        )
    # Unknown tag id fails without writing anything.
    with pytest.raises(ToolError) as excinfo:
        _call(
            "record_tag_feedback",
            {
                "item_id": real_item,
                "decisions": [{"tag_id": 99999, "outcome": "rejected"}],
            },
            test_user["id"],
        )
    assert "99999" in str(excinfo.value)
    assert TagFeedbackRepository(db_connection).get_stats(99999) == (0, 0)
    # Unknown item id fails as well.
    with pytest.raises(ToolError):
        _call(
            "record_tag_feedback",
            {
                "item_id": "00000000-0000-0000-0000-000000000000",
                "decisions": [{"tag_id": dragon, "outcome": "rejected"}],
            },
            test_user["id"],
        )


# ============================================================================
# update_tag (rename / category / implications)
# ============================================================================

def test_update_tag_renames_and_preserves_edges(
    db_connection, test_user, tag_ids
):
    impl_repo = TagImplicationRepository(db_connection)

    result = _call(
        "update_tag",
        {"name": "red_fox", "new_name": "red_fox_vulpes"},
        test_user["id"],
    )
    assert result["updated"]["name"] == "red_fox_vulpes"
    assert result["updated"]["renamed_from"] == "red_fox"

    # Same row: id, description and the implication edge survive.
    assert result["updated"]["id"] == tag_ids["red_fox"]
    repo = TagsRepository(db_connection)
    renamed = repo.get_by_id(tag_ids["red_fox"])
    assert renamed["name"] == "red_fox_vulpes"
    assert renamed["description"] == "a fox with red fur"
    assert repo.get_by_name("red_fox") == []
    assert impl_repo.get_direct_implications([tag_ids["red_fox"]]) == {
        tag_ids["red_fox"]: [tag_ids["canine"]]
    }


def test_update_tag_changes_category_by_slug_and_id(
    db_connection, test_user, tag_ids
):
    result = _call(
        "update_tag", {"name": "dragon", "category": "general"}, test_user["id"]
    )
    assert result["updated"]["category"] == "General"

    result = _call(
        "update_tag",
        {"name": "dragon", "category_id": 2},
        test_user["id"],
    )
    assert result["updated"]["category"] == "Species"


def test_update_tag_add_and_remove_implications(
    db_connection, test_user, tag_ids
):
    impl_repo = TagImplicationRepository(db_connection)

    result = _call(
        "update_tag",
        {"name": "red_fox", "add_implications": ["dragon"]},
        test_user["id"],
    )
    assert result["implications_added"] == ["dragon"]
    assert sorted(impl_repo.get_direct_implications([tag_ids["red_fox"]])[
        tag_ids["red_fox"]
    ]) == sorted([tag_ids["canine"], tag_ids["dragon"]])

    # The pre-existing edge is not touched and re-adding is reported.
    result = _call(
        "update_tag",
        {
            "name": "red_fox",
            "add_implications": ["canine"],
            "remove_implications": ["dragon"],
        },
        test_user["id"],
    )
    assert result["implications_already_existed"] == ["canine"]
    assert result["implications_removed"] == ["dragon"]
    assert impl_repo.get_direct_implications([tag_ids["red_fox"]]) == {
        tag_ids["red_fox"]: [tag_ids["canine"]]
    }

    # Removing an edge that does not exist is a reported no-op.
    result = _call(
        "update_tag",
        {"name": "red_fox", "remove_implications": ["dragon"]},
        test_user["id"],
    )
    assert "implications_removed" not in result


def test_update_tag_rejects_cycle_without_writing(
    db_connection, test_user, tag_ids
):
    impl_repo = TagImplicationRepository(db_connection)
    with pytest.raises(ToolError) as excinfo:
        _call(
            "update_tag",
            {"name": "canine", "add_implications": ["red_fox"]},
            test_user["id"],
        )
    assert "cycle" in str(excinfo.value)
    assert impl_repo.get_direct_implications([tag_ids["canine"]]) == {}


def test_update_tag_unknown_target_writes_nothing(
    db_connection, test_user, tag_ids
):
    with pytest.raises(ToolError) as excinfo:
        _call(
            "update_tag",
            {"name": "red_fox", "add_implications": ["missing_tag"]},
            test_user["id"],
        )
    assert "missing_tag" in str(excinfo.value)
    assert TagImplicationRepository(db_connection).get_direct_implications(
        [tag_ids["red_fox"]]
    ) == {tag_ids["red_fox"]: [tag_ids["canine"]]}

    # Renaming onto a taken name fails and keeps the old name.
    with pytest.raises(ToolError) as excinfo:
        _call(
            "update_tag",
            {"name": "red_fox", "new_name": "dragon"},
            test_user["id"],
        )
    assert "taken" in str(excinfo.value)
    assert TagsRepository(db_connection).get_by_id(
        tag_ids["red_fox"]
    )["name"] == "red_fox"


def test_update_tag_validates_arguments(db_connection, test_user, tag_ids):
    with pytest.raises(ToolError) as excinfo:
        _call("update_tag", {"name": "red_fox"}, test_user["id"])
    assert "nothing to change" in str(excinfo.value)

    with pytest.raises(ToolError):
        _call(
            "update_tag",
            {"name": "red_fox", "category": "general", "category_id": 1},
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call(
            "update_tag",
            {"name": "red_fox", "category": "no_such_category"},
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call(
            "update_tag",
            {"name": "red_fox", "add_implications": ["red_fox"]},
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call(
            "update_tag",
            {"name": "missing_tag", "new_name": "x"},
            test_user["id"],
        )


# ============================================================================
# delete_tag (delete / remap)
# ============================================================================

@pytest.fixture(scope="function")
def fox_items(db_connection, test_user, tag_ids) -> list:
    """Two items explicitly tagged red_fox, one of them also canine."""
    folder = FolderRepository(db_connection).create("Foxes", test_user["id"])
    item_ids = []
    for i in range(2):
        item_id = ItemRepository(db_connection).create(
            item_type="media",
            folder_id=folder,
            user_id=test_user["id"],
            title=f"fox_{i}.jpg",
        )
        db_connection.execute(
            "INSERT INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
            (item_id, tag_ids["red_fox"]),
        )
        if i == 0:
            db_connection.execute(
                "INSERT INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
                (item_id, tag_ids["canine"]),
            )
        item_ids.append(item_id)
    db_connection.commit()
    return item_ids


def test_delete_tag_removes_entry_and_usages(
    db_connection, test_user, tag_ids, fox_items
):
    result = _call(
        "delete_tag", {"name": "red_fox", "mode": "delete"}, test_user["id"]
    )
    assert result == {
        "deleted": "red_fox",
        "mode": "delete",
        "implication_edges_removed": 1,
    }

    repo = TagsRepository(db_connection)
    assert repo.get_by_name("red_fox") == []
    remaining = db_connection.execute(
        "SELECT COUNT(*) AS cnt FROM item_tags WHERE tag_id = ?",
        (tag_ids["red_fox"],),
    ).fetchone()["cnt"]
    assert remaining == 0
    # The canine edge on the shared item is untouched.
    assert [
        t["id"] for t in repo.get_item_tags_explicit(fox_items[0])
    ] == [tag_ids["canine"]]


def test_delete_tag_remap_moves_usages_to_target(
    db_connection, test_user, tag_ids, fox_items
):
    result = _call(
        "delete_tag",
        {"name": "red_fox", "mode": "remap", "target": "canine"},
        test_user["id"],
    )
    assert result == {
        "deleted": "red_fox",
        "mode": "remap",
        "target": "canine",
        "implication_edges_removed": 1,
    }

    repo = TagsRepository(db_connection)
    assert repo.get_by_name("red_fox") == []
    # Both items now carry canine; item 0 had it explicitly already,
    # item 1 gained it explicit via the remap.
    assert [
        t["id"] for t in repo.get_item_tags_explicit(fox_items[0])
    ] == [tag_ids["canine"]]
    assert [
        t["id"] for t in repo.get_item_tags_explicit(fox_items[1])
    ] == [tag_ids["canine"]]
    # The deleted tag's implication edge is gone, not re-created.
    assert TagImplicationRepository(db_connection).get_direct_implications(
        [tag_ids["canine"]]
    ) == {}


def test_delete_tag_validates_arguments(db_connection, test_user, tag_ids):
    with pytest.raises(ToolError) as excinfo:
        _call(
            "delete_tag", {"name": "red_fox", "mode": "remap"}, test_user["id"]
        )
    assert "target" in str(excinfo.value)

    with pytest.raises(ToolError):
        _call(
            "delete_tag",
            {"name": "red_fox", "mode": "remap", "target": "missing_tag"},
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call(
            "delete_tag",
            {"name": "red_fox", "mode": "remap", "target": "red_fox"},
            test_user["id"],
        )
    with pytest.raises(ToolError):
        _call("delete_tag", {"name": "missing_tag"}, test_user["id"])
    with pytest.raises(ToolError):
        _call(
            "delete_tag", {"name": "red_fox", "mode": "nuke"}, test_user["id"]
        )
    # Nothing above may have deleted anything.
    assert TagsRepository(db_connection).get_by_id(
        tag_ids["red_fox"]
    ) is not None


# ============================================================================
# search_items pagination
# ============================================================================

def test_search_items_pages_results(db_connection, test_user, tag_ids):
    """The 7 dragon-tagged items from the tag_ids fixture are walked in
    pages via offset/next_offset instead of being capped at one page."""
    first = _call(
        "search_items", {"query": "dragon", "limit": 3}, test_user["id"]
    )
    assert first["total"] == 7
    assert len(first["items"]) == 3
    assert first["offset"] == 0
    assert first["next_offset"] == 3

    middle = _call(
        "search_items",
        {"query": "dragon", "limit": 3, "offset": 3},
        test_user["id"],
    )
    assert len(middle["items"]) == 3
    assert middle["next_offset"] == 6

    tail = _call(
        "search_items",
        {"query": "dragon", "limit": 3, "offset": 6},
        test_user["id"],
    )
    assert len(tail["items"]) == 1
    assert "next_offset" not in tail

    # Pages tile the result set without overlaps or gaps.
    seen = [i["id"] for i in first["items"] + middle["items"] + tail["items"]]
    assert len(set(seen)) == 7

    # An offset past the end answers an empty final page.
    beyond = _call(
        "search_items",
        {"query": "dragon", "limit": 3, "offset": 7},
        test_user["id"],
    )
    assert beyond["items"] == []
    assert "next_offset" not in beyond
