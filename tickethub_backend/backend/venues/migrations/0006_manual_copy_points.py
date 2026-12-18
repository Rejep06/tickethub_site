from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('venues', '0005_all_geometry_seats'),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name='seat',
            name='seat_labels_complete_or_unknown',
        ),
        migrations.AddField(
            model_name='seat',
            name='manual_point',
            field=models.BooleanField(db_default=False, default=False, editable=False),
        ),
        migrations.AddConstraint(
            model_name='seat',
            constraint=models.CheckConstraint(condition=(
                (~models.Q(sector='') & ~models.Q(row='') & ~models.Q(number='')) |
                (models.Q(sector='', row='', number='') & ~models.Q(external_point_key='')) |
                models.Q(manual_point=True, external_point_key='', row='', number='')
            ), name='seat_labels_or_layout_point'),
        ),
    ]
