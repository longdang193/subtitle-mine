"""Open the actual compact settings disclosure in browser fixtures as needed."""
def open_settings(page):
    toggle = page.locator('#subtitle-mine-bar').get_by_role('button', name='Settings', exact=True)
    toggle.wait_for(state='visible')
    if toggle.get_attribute('aria-expanded') != 'true':
        toggle.click()
    page.locator('#subtitle-mine-settings').wait_for(state='visible')
    # The fixture has opened settings only to make existing controls accessible.
    # Return focus to the mining panel as a learner would before playing.
    page.locator('#subtitle-mine-bar').focus()
