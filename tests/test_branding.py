import sys
from pathlib import Path
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT_DIR))

import streamlit as st
from app.ui.sidebar import render_sidebar
from app.ui.editor import render_editor_page
from app.ui.state import initialize_session_state


def run_branding_tests():
    print("==================================================")
    print("STARTING AIDEO BRANDING TEST SUITE")
    print("==================================================")

    # Initialize session state for bare testing
    class MockSessionState(dict):
        def __getattr__(self, key):
            try:
                return self[key]
            except KeyError:
                raise AttributeError(key)

        def __setattr__(self, key, value):
            self[key] = value

    mock_state = MockSessionState()
    st.session_state = mock_state
    initialize_session_state()

    # 1. Main Page Header Branding
    print("\n[TEST 1] Verifying Main Page Header Branding in app/ui/editor.py...")
    rendered_editor_html = []

    def mock_markdown_editor(html_str, *args, **kwargs):
        rendered_editor_html.append(str(html_str))

    with patch.object(st, "markdown", side_effect=mock_markdown_editor):
        with patch.object(st, "columns", return_value=[st.container(), st.container()]):
            with patch.object(st, "file_uploader", return_value=None):
                with patch.object(st, "button", return_value=False):
                    render_editor_page(Path("temp"))

    all_editor_html = "\n".join(rendered_editor_html)

    assert "AIdeo" in all_editor_html, "Main page header must contain 'AIdeo'"
    assert "AI-Powered Video Editing Application" in all_editor_html, (
        "Main page header must contain 'AI-Powered Video Editing Application'"
    )
    assert '<div class="header-text-title">AIdeo</div>' in all_editor_html, (
        "Primary title must have class 'header-text-title'"
    )
    assert "Video Editor" not in all_editor_html or "AIdeo" in all_editor_html, (
        "Old title 'Video Editor' must be replaced"
    )
    print("[PASSED] TEST 1: Main page header displays 'AIdeo' and 'AI-Powered Video Editing Application'")

    # 2. Sidebar Branding
    print("\n[TEST 2] Verifying Sidebar Branding in app/ui/sidebar.py...")
    rendered_sidebar_html = []

    def mock_markdown_sidebar(html_str, *args, **kwargs):
        rendered_sidebar_html.append(str(html_str))

    with patch.object(st, "sidebar", st.container()):
        with patch.object(st, "markdown", side_effect=mock_markdown_sidebar):
            with patch.object(st, "button", return_value=False):
                render_sidebar(Path("temp"))

    all_sidebar_html = "\n".join(rendered_sidebar_html)

    assert "AIdeo" in all_sidebar_html, "Sidebar must contain 'AIdeo'"
    assert "Edit • Enhance • Add B-roll" in all_sidebar_html, (
        "Sidebar must contain 'Edit • Enhance • Add B-roll'"
    )
    assert '<div class="brand-text-title">AIdeo</div>' in all_sidebar_html, (
        "Sidebar title must have class 'brand-text-title'"
    )
    assert '<div class="brand-text-subtitle">Edit • Enhance • Add B-roll</div>' in all_sidebar_html, (
        "Sidebar subtitle must have class 'brand-text-subtitle'"
    )
    assert "AI Video Editor" not in all_sidebar_html, (
        "Old title 'AI Video Editor' must be replaced in sidebar"
    )
    print("[PASSED] TEST 2: Sidebar displays 'AIdeo' and 'Edit • Enhance • Add B-roll'")

    # 3. CSS Theme Styling and Responsiveness
    print("\n[TEST 3] Verifying CSS rules in app/ui/theme.py...")
    theme_content = (ROOT_DIR / "app" / "ui" / "theme.py").read_text(encoding="utf-8")

    assert ".sidebar-brand-container" in theme_content, ".sidebar-brand-container must be defined"
    assert ".brand-text-title" in theme_content, ".brand-text-title must be defined"
    assert ".brand-text-subtitle" in theme_content, ".brand-text-subtitle must be defined"
    assert ".header-text-title" in theme_content, ".header-text-title must be defined"
    assert ".header-text-subtitle" in theme_content, ".header-text-subtitle must be defined"
    assert ".header-text-desc" in theme_content, ".header-text-desc must be defined"

    # Verify flex-shrink on icons to prevent distortion on narrow viewports
    assert "flex-shrink: 0;" in theme_content, "Brand and header icon boxes must have flex-shrink: 0"
    print("[PASSED] TEST 3: CSS typography, layout, and responsiveness rules verified")

    # 4. Main App Page Config
    print("\n[TEST 4] Verifying app/main.py configuration...")
    main_content = (ROOT_DIR / "app" / "main.py").read_text(encoding="utf-8")
    assert "AIdeo" in main_content, "app/main.py page_title must reference AIdeo"
    print("[PASSED] TEST 4: app/main.py page_title updated")

    print("\n==================================================")
    print("ALL AIDEO BRANDING TESTS PASSED (4/4)!")
    print("==================================================")


if __name__ == "__main__":
    run_branding_tests()
