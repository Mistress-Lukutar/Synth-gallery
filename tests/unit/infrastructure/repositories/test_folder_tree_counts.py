'''
File:   test_folder_tree_counts.py
Brief:  Unit tests for subtree count aggregation in FolderRepository.
Author: Mistress-Lukutar
Date:   2026-12-27
Version: v1.0.0

FolderRepository._aggregate_subtree_counts must fold per-folder item counts
up the tree (each folder = own + all descendants) without re-walking
subtrees — the pure-Python replacement of the old per-folder recursive CTE.
'''

from app.infrastructure.repositories.folder_repository import FolderRepository


class TestAggregateSubtreeCounts:
    def test_single_folder_own_count(self):
        result = FolderRepository._aggregate_subtree_counts(
            [('a', None)], {'a': 3}
        )
        assert result == {'a': 3}

    def test_chain_sums_up(self):
        # a <- b <- c with 1/2/3 items: a sees 6, b sees 5, c sees 3.
        result = FolderRepository._aggregate_subtree_counts(
            [('a', None), ('b', 'a'), ('c', 'b')], {'a': 1, 'b': 2, 'c': 3}
        )
        assert result == {'a': 6, 'b': 5, 'c': 3}

    def test_branches_and_missing_counts(self):
        # a <- b, a <- c; only b has items.
        result = FolderRepository._aggregate_subtree_counts(
            [('a', None), ('b', 'a'), ('c', 'a')], {'b': 4}
        )
        assert result == {'a': 4, 'b': 4, 'c': 0}

    def test_multiple_roots_stay_separate(self):
        result = FolderRepository._aggregate_subtree_counts(
            [('a', None), ('a1', 'a'), ('z', None), ('z1', 'z')],
            {'a1': 2, 'z1': 5},
        )
        assert result == {'a': 2, 'a1': 2, 'z': 5, 'z1': 5}

    def test_child_listed_before_parent_in_input(self):
        # Input order must not matter.
        result = FolderRepository._aggregate_subtree_counts(
            [('c', 'b'), ('b', 'a'), ('a', None)], {'c': 1}
        )
        assert result == {'a': 1, 'b': 1, 'c': 1}

    def test_dangling_parent_is_not_crashed_into(self):
        # Parent id outside the folder set: the subtree stays under the root.
        result = FolderRepository._aggregate_subtree_counts(
            [('a', None), ('b', 'ghost')], {'b': 2}
        )
        assert result == {'a': 0, 'b': 2}