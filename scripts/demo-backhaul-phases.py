#!/usr/bin/env python3
"""Демо-фазы обратных рейсов в живой БД диспетчерской (без полного ресета):
  - рейс Черных: активный, обратка ATI.SU закрыта, порожний возврат на базу
    («Обратная заявка выполнена», заказ ЗК-2109);
  - рейс Мартынова: выгрузка в Динской пройдена, waitingReturn=1
    («Поиск заявки обратного маршрута», заказ ЗК-2115);
  - рейс Юсупова: выгрузка в Горячем Ключе пройдена, порожний возврат на базу
    («Рейс выполнен», заказ ЗК-2116).
Идемпотентен: повторный запуск ничего не дублирует.
"""
import sqlite3
import uuid
import time

DB = 'db/custom.db'
now = int(time.time() * 1000)
DAY = 86400000
MIN = 60000


def insert(cur, table, cols, vals):
    assert len(cols) == len(vals), f'{table}: {len(cols)} cols vs {len(vals)} vals'
    ph = ','.join(['?'] * len(vals))
    cur.execute(f'INSERT INTO {table} ({",".join(cols)}) VALUES ({ph})', vals)


def add_event(cur, leg, status, actor_id, ts, device='DEV-101', seq=None):
    insert(cur, 'DispatchStatusEvent',
           ['id', 'legId', 'status', 'type', 'actorRole', 'actorId', 'deviceId',
            'seqNo', 'clientTs', 'serverTs', 'receivedOffline', 'clockSkew', 'superseded',
            'lateArrival', 'needsReview', 'legacy', 'appliedByReview', 'skippedConflict',
            'result', 'createdAt'],
           [str(uuid.uuid4()), leg, status, 'status', 'driver' if actor_id else 'system',
            actor_id, device if actor_id else None, seq, ts, ts,
            0, 0, 0, 0, 0, 0, 0, 0, 'applied', ts])


def main():
    con = sqlite3.connect(DB)
    cur = con.cursor()

    # ——— 1. Рейс Черных (d0ab8343…): активный + порожний возврат ———
    cur.execute("SELECT id FROM DispatchTrip WHERE id LIKE 'd0ab8343%'")
    trip3 = cur.fetchone()[0]
    cur.execute("UPDATE DispatchTrip SET status='active', endedAt=NULL, waitingReturn=0 WHERE id=?", (trip3,))
    cur.execute("SELECT COUNT(*) FROM DispatchLeg WHERE tripId=? AND type='empty_return'", (trip3,))
    if cur.fetchone()[0] == 0:
        leg33 = str(uuid.uuid4())
        insert(cur, 'DispatchLeg',
               ['id', 'tripId', 'seq', 'type', 'cargoSource', 'loadPoint', 'unloadPoint',
                'loadDatePlan', 'unloadDatePlan', 'status', 'statusSource', 'statusSetAt',
                'cargoDesc', 'kmPlan', 'docsPending', 'docsLost', 'version', 'createdAt', 'updatedAt'],
               [leg33, trip3, 3, 'empty_return', 'manual',
                'Краснодар, база «Кубань-Терминал»', 'Абинск (АЭМЗ)',
                now - 3 * DAY, now - int(2.8 * DAY), 'en_route', 'driver', now - 95 * MIN,
                'Возврат порожняком на базу АЭМЗ', 292, 0, 0, 1, now, now])
        add_event(cur, leg33, 'assigned', None, now - 3 * DAY, device=None)
        add_event(cur, leg33, 'en_route', None, now - 95 * MIN, device='DEV-103', seq=1)
        # системное событие без актёра-водителя: actorRole поправим на system
        cur.execute("UPDATE DispatchStatusEvent SET actorId=NULL WHERE legId=? AND status='en_route'", (leg33,))
        print('рейс Черных: активный + порожний возврат (ЗК-2109 → «Обратная заявка выполнена»)')

    # ——— 2. Рейс Мартынова: выгрузка в Динской, ждёт обратку ———
    cur.execute("SELECT id FROM Driver WHERE fullName LIKE 'Мартынов%'")
    martynov = cur.fetchone()[0]
    cur.execute("SELECT id FROM Truck WHERE plate='РВ 60388 23'")
    maz = cur.fetchone()[0]
    cur.execute("SELECT id FROM DispatchOrder WHERE number='ЗК-2115'")
    o15 = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM DispatchLeg WHERE orderId=?", (o15,))
    if cur.fetchone()[0] == 0:
        trip5 = str(uuid.uuid4())
        leg51 = str(uuid.uuid4())
        insert(cur, 'DispatchTrip',
               ['id', 'vehicleId', 'trailerId', 'driverId', 'startedAt', 'endedAt',
                'status', 'ackStatus', 'ackAt', 'waitingReturn', 'incidentOpen',
                'version', 'createdAt', 'updatedAt'],
               [trip5, maz, None, martynov, now - 4 * DAY, None,
                'active', 'acknowledged', now - 4 * DAY, 1, 0, 1, now, now])
        insert(cur, 'DispatchLeg',
               ['id', 'tripId', 'seq', 'type', 'cargoSource', 'loadPoint', 'unloadPoint',
                'loadDatePlan', 'unloadDatePlan', 'loadDateFact', 'unloadDateFact', 'status',
                'statusSource', 'statusSetAt', 'cargoDesc', 'weightT', 'kmPlan', 'kmFact',
                'odometerStart', 'odometerEnd', 'rate', 'orderId', 'docsPending', 'docsLost',
                'version', 'createdAt', 'updatedAt'],
               [leg51, trip5, 1, 'main', 'manual', 'Абинск (АЭМЗ)', 'Динская, ул. Красная, 9',
                now - 3 * DAY, now - 3 * DAY, now - 3 * DAY, now - 3 * DAY,
                'completed', 'driver', now - 3 * DAY, 'Труба профильная 60×60×4', 12, 118, 121,
                402118, 402239, 1120, o15, 0, 0, 1, now, now])
        add_event(cur, leg51, 'completed', martynov, now - 3 * DAY, device='DEV-103')
        cur.execute("UPDATE DispatchOrder SET status='planned', updatedAt=? WHERE id=?", (now, o15))
        cur.execute("SELECT COUNT(*) FROM DispatchVehicleBinding WHERE driverId=?", (martynov,))
        if cur.fetchone()[0] == 0:
            insert(cur, 'DispatchVehicleBinding',
                   ['id', 'driverId', 'vehicleId', 'trailerId', 'pinnedAt', 'updatedAt'],
                   [str(uuid.uuid4()), martynov, maz, None, now - 29 * DAY, now])
        print('рейс Мартынова: Динская, waitingReturn=1 (ЗК-2115 → «Поиск заявки обратного маршрута»)')

    # ——— 3. Рейс Юсупова: выгрузка в Горячем Ключе, возврат порожняком ———
    cur.execute("SELECT id FROM Driver WHERE fullName LIKE 'Юсупов%'")
    yusupov = cur.fetchone()[0]
    cur.execute("SELECT id FROM Truck WHERE plate='РВ 56444 23'")
    scania = cur.fetchone()[0]
    cur.execute("SELECT id FROM Trailer WHERE plate='АЕ 77883 23'")
    schmitz = cur.fetchone()[0]
    cur.execute("SELECT id FROM DispatchOrder WHERE number='ЗК-2116'")
    o16 = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM DispatchLeg WHERE orderId=?", (o16,))
    if cur.fetchone()[0] == 0:
        trip6 = str(uuid.uuid4())
        leg61 = str(uuid.uuid4())
        leg62 = str(uuid.uuid4())
        insert(cur, 'DispatchTrip',
               ['id', 'vehicleId', 'trailerId', 'driverId', 'startedAt', 'endedAt',
                'status', 'ackStatus', 'ackAt', 'waitingReturn', 'incidentOpen',
                'version', 'createdAt', 'updatedAt'],
               [trip6, scania, schmitz, yusupov, now - 2 * DAY, None,
                'active', 'acknowledged', now - 2 * DAY, 0, 0, 1, now, now])
        insert(cur, 'DispatchLeg',
               ['id', 'tripId', 'seq', 'type', 'cargoSource', 'loadPoint', 'unloadPoint',
                'loadDatePlan', 'unloadDatePlan', 'loadDateFact', 'unloadDateFact', 'status',
                'statusSource', 'statusSetAt', 'cargoDesc', 'weightT', 'kmPlan', 'kmFact',
                'odometerStart', 'odometerEnd', 'rate', 'orderId', 'docsPending', 'docsLost',
                'version', 'createdAt', 'updatedAt'],
               [leg61, trip6, 1, 'main', 'manual', 'Абинск (АЭМЗ)', 'Горячий Ключ, ул. Ленина, 184',
                now - 2 * DAY, now - 1 * DAY, now - 2 * DAY, now - 1 * DAY,
                'completed', 'driver', now - 1 * DAY, 'Швеллер 12П', 18, 68, 70,
                409330, 409400, 1240, o16, 0, 0, 1, now, now])
        insert(cur, 'DispatchLeg',
               ['id', 'tripId', 'seq', 'type', 'cargoSource', 'loadPoint', 'unloadPoint',
                'loadDatePlan', 'unloadDatePlan', 'status', 'statusSource', 'statusSetAt',
                'cargoDesc', 'kmPlan', 'docsPending', 'docsLost', 'version', 'createdAt', 'updatedAt'],
               [leg62, trip6, 2, 'empty_return', 'manual', 'Горячий Ключ, ул. Ленина, 184', 'Абинск (АЭМЗ)',
                now - 1 * DAY, now - int(0.9 * DAY), 'en_route', 'driver', now - 26 * MIN,
                'Возврат порожняком на базу АЭМЗ', 68, 0, 0, 1, now, now])
        add_event(cur, leg61, 'completed', yusupov, now - 1 * DAY)
        add_event(cur, leg62, 'assigned', None, now - 1 * DAY, device=None)
        add_event(cur, leg62, 'en_route', yusupov, now - 26 * MIN, seq=1)
        cur.execute("UPDATE DispatchOrder SET status='planned', updatedAt=? WHERE id=?", (now, o16))
        print('рейс Юсупова: Горячий Ключ, порожний возврат (ЗК-2116 → «Рейс выполнен»)')

    con.commit()
    con.close()
    print('Готово: демо-фазы обратных рейсов в живой БД')


if __name__ == '__main__':
    main()
