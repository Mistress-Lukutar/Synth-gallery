'''
File:   test_tag_suggestion_batching.py
Brief:  Parity tests for the batched co-occurrence and feedback queries.
Author: Mistress-Lukutar
Date:   2026-12-28
Version: v1.0.0

The batch versions of get_joint_counts and get_stats_for_tags must return
exactly what their per-tag counterparts return — the suggestion scorer
relies on that equivalence — including missing rows, reverse pair
orientation and the empty-context fallback.
'''
import pytest

from app.infrastructure.repositories import (
    TagCooccurrenceRepository,
    TagFeedbackRepository,
    TagsRepository,
)


@pytest.fixture
def seed(db_connection):
    '''Create five tags in one category; return their ids in name order.'''
    tags = TagsRepository(db_connection)
    category = tags.create_category('Animals', 'animals', '#6b7280', 0)
    return [tags.create(name, category) for name in ('cat', 'dog', 'fish', 'bird', 'lizard')]


class TestJointCountsBatch:
    def test_matches_single_queries(self, db_connection, seed):
        cat, dog, fish, bird, _ = seed
        cooc = TagCooccurrenceRepository(db_connection)
        cooc.update_deltas([(cat, dog), (cat, fish), (dog, bird)], [])

        related = [dog, fish, bird]
        batch = cooc.get_joint_counts_batch([cat, dog], related)
        for tid in (cat, dog):
            single = cooc.get_joint_counts(tid, related)
            for rel in related:
                assert batch[tid].get(rel, 0) == single.get(rel, 0)

    def test_reverse_pair_orientation(self, db_connection, seed):
        # Rows are stored a < b; querying the b-side tag must still match.
        cat, dog = seed[0], seed[1]
        cooc = TagCooccurrenceRepository(db_connection)
        cooc.update_deltas([(cat, dog)], [])
        assert cooc.get_joint_counts_batch([dog], [cat])[dog] == {cat: 1}

    def test_tags_without_rows_map_to_empty(self, db_connection, seed):
        cooc = TagCooccurrenceRepository(db_connection)
        assert cooc.get_joint_counts_batch([seed[0]], [seed[1]]) == {seed[0]: {}}


class TestFeedbackStatsBatch:
    def test_matches_single_queries(self, db_connection, seed):
        cat, dog, fish, bird, lizard = seed
        fb = TagFeedbackRepository(db_connection)
        fb.record('item-1', [cat, dog], fish, 'accepted')
        fb.record('item-2', [cat], fish, 'accepted')
        fb.record('item-3', [bird], fish, 'rejected')
        fb.record('item-4', [cat], lizard, 'accepted')

        current = [cat, dog]
        batch = fb.get_stats_for_tags_batch([fish, bird, lizard], current)
        for tid in (fish, bird, lizard):
            assert batch[tid] == fb.get_stats_for_tags(tid, current)

    def test_missing_feedback_is_zero_pair(self, db_connection, seed):
        # bird's only feedback context shares no tag with the current ones.
        fb = TagFeedbackRepository(db_connection)
        fb.record('item-3', [seed[3]], seed[2], 'rejected')
        batch = fb.get_stats_for_tags_batch([seed[2]], [seed[0], seed[1]])
        assert batch[seed[2]] == (0, 0)

    def test_empty_context_falls_back_to_plain_stats(self, db_connection, seed):
        fish = seed[2]
        fb = TagFeedbackRepository(db_connection)
        fb.record('item-1', [seed[0], seed[1]], fish, 'accepted')
        fb.record('item-2', [seed[4]], fish, 'rejected')
        batch = fb.get_stats_for_tags_batch([fish], [])
        assert batch[fish] == fb.get_stats(fish) == (1, 1)