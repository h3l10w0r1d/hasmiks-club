"""Writing an event's time the way a person reading it needs to see it.

`Event.event_date` is a true instant (timestamptz). `Event.timezone` says
which wall clock that instant should be written as — the zone the event
physically happens in, not the reader's.

This matters most in email, which is read anywhere: a reminder that says
"18:30" to a member in Yerevan has to say "18:30" to her daughter in
Los Angeles too, because they are both walking into the same room at the
same moment. Formatting the raw UTC instant (what every call site did
before this module existed) printed neither.
"""
from datetime import datetime, timezone as _timezone
from zoneinfo import ZoneInfo

DEFAULT_TZ = "Asia/Yerevan"


def event_zone(event) -> ZoneInfo:
    """The event's zone, falling back to Yerevan for a row that predates the
    column or carries something the host's tz database doesn't know."""
    try:
        return ZoneInfo(getattr(event, "timezone", None) or DEFAULT_TZ)
    except Exception:
        return ZoneInfo(DEFAULT_TZ)


def local_dt(event) -> datetime:
    """The event's instant, expressed in its own zone."""
    when = event.event_date
    if when.tzinfo is None:
        # A naive value out of the DB is UTC — that is what the column holds.
        when = when.replace(tzinfo=_timezone.utc)
    return when.astimezone(event_zone(event))


def zone_label(event) -> str:
    """"Yerevan" from "Asia/Yerevan" — the city is what people recognise.

    Resolved through event_zone() rather than read off the raw string, so a
    row with an unrecognised zone is labelled with the zone whose clock it
    was actually printed in instead of naming one it wasn't.
    """
    return event_zone(event).key.split("/")[-1].replace("_", " ")


def format_for_email(event) -> str:
    """e.g. "December 20, 2026 at 18:30 (Yerevan time)".

    The zone is named every time, including for local events. It costs two
    words and removes the one question a recipient abroad would otherwise
    have to work out for themselves.
    """
    return f"{local_dt(event).strftime('%B %d, %Y at %H:%M')} ({zone_label(event)} time)"
