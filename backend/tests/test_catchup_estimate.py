"""The Catch me up estimate: every number sits alone in an element the motion layer
counts (data-motion-count, a stable id), and values stay escaped."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from bs4 import BeautifulSoup

from app.routers.web.app.catchup import htmx_catchup_estimate

MODEL = "<b>gpt-4o"


async def _estimate(count, *, limit=500, model=MODEL, cost=0.0123):
    result = MagicMock()
    result.scalar_one_or_none.return_value = None
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    with (
        patch("app.services.catchup_service.count_catchup_articles", AsyncMock(return_value=count)),
        patch("app.services.ai_service.get_slot_config", AsyncMock(return_value=("openai", model, None))),
        patch("app.services.stats_service._calc_cost", return_value=(cost, False)),
    ):
        response = await htmx_catchup_estimate(
            request=MagicMock(), period="7days", filter_status="all", label_filter=None,
            filter_score_min=None, scope_include=None, article_limit=limit,
            include_snippet=None, user=SimpleNamespace(id=1), db=db,
        )
    return response.body.decode()


def _counters(html):
    nodes = BeautifulSoup(html, "html.parser").select("[data-motion-count]")
    assert all(not n.find(True) for n in nodes), "a counter holds text only"
    ids = [n["id"] for n in nodes]
    assert len(ids) == len(set(ids))
    return {n["id"].removeprefix("catchup-estimate-"): n.get_text() for n in nodes}


@pytest.mark.asyncio
async def test_each_number_has_its_own_counter():
    html = await _estimate(12)
    assert _counters(html) == {"count": "12", "cost": "~$0.0123", "articles": "12"}
    assert BeautifulSoup(html, "html.parser").get_text().startswith("12 articlesEstimated cost: ~$0.0123 (12 articles")


@pytest.mark.asyncio
async def test_over_the_limit_the_used_number_is_a_counter_too():
    html = await _estimate(40, limit=25)
    assert _counters(html) == {"count": "40", "used": "25", "cost": "~$0.0123", "articles": "25"}
    assert "will be used)" in html


@pytest.mark.asyncio
async def test_the_model_name_is_escaped_and_outside_the_counters():
    html = await _estimate(3)
    assert "<b>" not in html and "&lt;b&gt;gpt-4o" in html
    assert not any("gpt" in text for text in _counters(html).values())


@pytest.mark.asyncio
@pytest.mark.parametrize("kwargs", [{"model": None}, {"cost": None}])
async def test_without_a_price_only_the_article_count_is_a_counter(kwargs):
    assert _counters(await _estimate(7, **kwargs)) == {"count": "7"}
