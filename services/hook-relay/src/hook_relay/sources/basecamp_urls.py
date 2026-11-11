"""Print the Basecamp webhook URLs: python -I -m hook_relay.sources.basecamp_urls (basecamp-urls.sh runs it).

One line per project in [basecamp] projects: id, name and public payload URL, tab-separated.
"""

from ..settings import from_environ
from .basecamp import urls


def main() -> None:
    for line in urls(from_environ()):
        print(line)


if __name__ == "__main__":
    main()
