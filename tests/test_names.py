import pytest

from hospital_ops_copilot.analytics.names import display_name


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("UPMC CHAUTAUQUA AT WCA", "UPMC Chautauqua at WCA"),
        ("NYC HEALTH + HOSPITALS / SOUTH BROOKLYN", "NYC Health + Hospitals / South Brooklyn"),
        ("THE UNIVERSITY OF TEXAS MD ANDERSON", "The University of Texas MD Anderson"),
        ("D W MCMILLAN MEMORIAL HOSPITAL", "D W McMillan Memorial Hospital"),
        ("ST. MARY'S MEDICAL CTR", "St. Mary's Medical Ctr"),
        ("HARBOR-UCLA MEDICAL CENTER", "Harbor-UCLA Medical Center"),
        ("BRONXCARE HOSPITAL CENTER", "BronxCare Hospital Center"),
        ("HCA HEALTHONE ROSE", "HCA HealthONE Rose"),
        ("MCPHERSON HOSPITAL  INC.", "McPherson Hospital Inc."),
        ("LYNN COUNTY HOSPITAL DISTRICT", "Lynn County Hospital District"),
        ("KFH SAN JOSE", "KFH San Jose"),
        ("", ""),
    ],
)
def test_display_name(raw, expected):
    assert display_name(raw) == expected
