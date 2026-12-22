Feature: Previewing images and Markdown
  Images open as images, and Markdown can be read as a page, without leaving the app. A document
  comes from whoever wrote the repository, so its page cannot run code or load anything remote.

  @core
  Scenario Outline: Only images inside the workspace are read
    Given a repository "alpha" with "logo.png" of 1 lines and "notes.txt" of 1 lines committed
    When I open "<file>" in "alpha" as an image
    Then the image is <result>

    Examples:
      | file        | result    |
      | logo.png    | shown     |
      | notes.txt   | not shown |
      | missing.png | not shown |
      | ../logo.png | not shown |

  @ui
  Scenario: A changed image opens as an image
    Given a session open in repository "alpha"
    And a small image "dot.png" is added to "alpha"
    And I look at the changes in "alpha"
    When I select the change "dot.png"
    Then the image is shown at "1 × 1"

  @ui
  Scenario: Reading Markdown as a page, with nothing in it running or loaded from the web
    Given a session open in repository "alpha"
    And a hostile Markdown file "guide.md" is added to "alpha"
    And I look at the changes in "alpha"
    And I select the change "guide.md"
    When I choose "Preview"
    Then the page shows the heading "Guide"
    And the page has no scripts, styles, forms or remote images
